"use server";

import { revalidatePath } from "next/cache";

import type { SupabaseClient } from "@supabase/supabase-js";

import { getServiceClient } from "@/lib/supabase/clients";
import { requireRole, requireCapability, type StaffContext } from "@/lib/auth/dal";
import { priceCart } from "@/lib/ordering/pricing";
import { roundKey, looseAfterStamp } from "@/lib/ordering/tab-rounds";
import { placeDineInOrder } from "./dine-in-orders";
import { getTab } from "@/lib/repositories/dine-in-tabs";
import { isTelegramConfigured, restaurantChatId, sendTelegramMessage } from "@/lib/notifications/telegram";

/**
 * A table's tab.
 *
 * Two rules the whole file turns on.
 *
 * One: a line the kitchen has not seen is the waiter's to change, and a line
 * it has seen is not. `sent_order_id` is that fact, so every write checks it
 * rather than trusting the screen.
 *
 * Two: there are two tablets on this floor and they will disagree — with
 * each other and with the database, which is the only one that is right.
 * Nothing here decides anything from a read taken a moment earlier. Every
 * write is conditional and every write's result is counted; a write that
 * matched less than it meant to is an error said out loud, never a success.
 */

type FailCode =
  /** Cancelled on the bill; the kitchen still does not know. A human must go. */
  | "kitchen_not_told"
  | "already_cancelled"
  | "already_sent"
  | "tab_closed"
  | "unsent_remain"
  | "not_yours";

type Fail = { ok: false; error: string; code?: FailCode };
const fail = (error: string, code?: FailCode): Fail => ({ ok: false, error, code });
/**
 * The one failure a waiter must not skim past: the bill is right but the
 * kitchen is still cooking a cancelled dish. The screen decides how loud to
 * be from this code, never from the wording — a reworded sentence would
 * otherwise silently downgrade the most important alert on the floor.
 */
const kitchenNotTold = (error: string): Fail => fail(error, "kitchen_not_told");

type Db = SupabaseClient;

/* ------------------------------------------------------------------------ */

/**
 * The tab as the DATABASE has it, with the caller authorised against the
 * branch that tab is really in.
 *
 * `locationId` arrives from a tablet and is therefore a claim, not a fact.
 * Authorising against it would let a waiter scoped to Balham pass Balham's
 * id alongside a Tooting tab id and act on another branch's table. So the
 * tab is read first and the role check is run against its own location; the
 * claim is then compared to it, and a mismatch is refused rather than
 * quietly corrected, because a tablet that disagrees with the database about
 * which room it is in is a tablet nobody should be writing from.
 */
async function authorizeTab(
  supabase: Db,
  tabId: string,
  claimedLocationId: string,
): Promise<{ ok: true; locationId: string; ctx: StaffContext } | Fail> {
  const { data, error } = await supabase
    .from("dine_in_tabs")
    .select("id, location_id, status")
    .eq("id", tabId)
    .maybeSingle();
  if (error) {
    console.error("[tab] could not read the tab", error.message);
    return fail("Could not reach that table — please try again.");
  }
  if (!data) return fail("That table is no longer open.", "tab_closed");
  if (data.status !== "open") return fail("That table has been closed.", "tab_closed");

  const locationId = data.location_id as string;
  const ctx = await requireRole("staff", locationId);
  if (locationId !== claimedLocationId) {
    return fail("That table is in a different branch. Reload and try again.", "not_yours");
  }
  return { ok: true, locationId, ctx };
}

/**
 * Whether the kitchen was actually told about a cancellation.
 *
 * `null` means we do not know — the column is not there yet on a database
 * where 0044 has not run. Unknown is treated as "not told" everywhere it
 * matters, because the cost of a false "told" is a dish nobody stops
 * cooking, and the cost of a false "not told" is a waiter saying it twice.
 */
async function voidNotified(supabase: Db, lineId: string): Promise<boolean | null> {
  const { data, error } = await supabase
    .from("dine_in_tab_items")
    .select("void_notified_at")
    .eq("id", lineId)
    .maybeSingle();
  if (error) return null;
  return (data?.void_notified_at ?? null) !== null;
}

/* ------------------------------------------------------------------------ */

/** Opens the table's tab, or hands back the one already open on it. */
export async function openTab(input: { locationId: string; tableId: string }): Promise<{ ok: true; tabId: string } | Fail> {
  await requireCapability("orders");
  const supabase = getServiceClient();
  if (!supabase) return fail("Database not connected.");

  // The table decides the branch, not the tablet. A tab opened with a
  // mismatched location_id would still take the partial unique index on
  // table_id and lock the table's real branch out of its own table.
  const { data: table, error: tableError } = await supabase
    .from("tables")
    .select("id, location_id, is_active")
    .eq("id", input.tableId)
    .maybeSingle();
  if (tableError) {
    console.error("[tab] could not read the table", tableError.message);
    return fail("Could not open the table — please try again.");
  }
  if (!table) return fail("That table no longer exists.", "not_yours");
  const locationId = table.location_id as string;
  const ctx = await requireRole("staff", locationId);
  if (locationId !== input.locationId) {
    return fail("That table is in a different branch. Reload and try again.", "not_yours");
  }
  if (table.is_active === false) return fail("That table is not in use. A manager can re-enable it under Tables & hours.");

  const { data: open, error: readError } = await supabase
    .from("dine_in_tabs")
    .select("id")
    .eq("table_id", input.tableId)
    .eq("status", "open")
    .maybeSingle();
  if (readError) {
    console.error("[tab] could not check for an open tab", readError.message);
    return fail("Could not open the table — please try again.");
  }
  if (open) return { ok: true, tabId: open.id as string };

  const { data, error } = await supabase
    .from("dine_in_tabs")
    .insert({ location_id: locationId, table_id: input.tableId, opened_by: ctx.userId })
    .select("id")
    .single();

  if (error || !data) {
    // Two waiters tapped the same table at the same moment. The partial unique
    // index refuses the second, which is the point — read the winner and use
    // it, so they land on one tab instead of splitting the bill.
    const { data: raced } = await supabase
      .from("dine_in_tabs").select("id").eq("table_id", input.tableId).eq("status", "open").maybeSingle();
    if (raced) return { ok: true, tabId: raced.id as string };
    console.error("[tab] could not open the tab", error);
    return fail("Could not open the table — please try again.");
  }

  revalidatePath("/admin/orders/tables");
  return { ok: true, tabId: data.id as string };
}

/**
 * Adds a dish. The price is taken from the database now and kept on the line,
 * the way order_items does, so a menu price changed mid-meal does not quietly
 * rewrite what this table is asked to pay.
 */
export async function addTabItem(input: {
  tabId: string;
  locationId: string;
  itemId: string;
  modifierIds: string[];
  modifierNames: string[];
  qty: number;
  notes?: string;
}): Promise<{ ok: true } | Fail> {
  await requireCapability("orders");
  const supabase = getServiceClient();
  if (!supabase) return fail("Database not connected.");
  if (input.qty < 1 || input.qty > 50) return fail("That quantity does not look right.");

  // A dish added to a tab somebody else has just closed is never sent, never
  // billed, and gone from every screen. The tab has to still be open, and it
  // has to be ours.
  const auth = await authorizeTab(supabase, input.tabId, input.locationId);
  if (!auth.ok) return auth;

  // Pricing this one line also checks the dish is still on sale and the
  // options belong to it — the same guard the website gets, not a second one.
  const priced = await priceCart(
    auth.locationId, "collection",
    [{ itemId: input.itemId, modifierIds: input.modifierIds, modifierNames: input.modifierNames, qty: input.qty, notes: input.notes }],
    null, null, 0, true,
  );
  if (!priced.ok) return fail(priced.error);
  const line = priced.lines[0];
  if (!line) return fail("That dish could not be added.");

  const { data: added, error } = await supabase.from("dine_in_tab_items").insert({
    tab_id: input.tabId,
    item_id: line.itemId,
    name: line.name,
    unit_price_pence: line.unitPence,
    modifier_ids: line.modifiers.map((m) => m.id),
    modifier_names: line.modifiers.map((m) => m.name),
    qty: line.qty,
    notes: input.notes?.trim() || null,
    added_by: auth.ctx.userId,
  }).select("id").single();
  if (error) {
    console.error("[tab] could not add the dish", error.message);
    return fail("That dish could not be added — please try again.");
  }

  // Re-checked after the insert, not only before it: the other tablet can
  // close the tab in the gap between the two. A dish left on a closed tab
  // is never sent, never billed and invisible on every screen, so it is
  // taken straight back off and the waiter is told plainly.
  const { data: stillOpen } = await supabase
    .from("dine_in_tabs").select("status").eq("id", input.tabId).maybeSingle();
  if (stillOpen && stillOpen.status !== "open") {
    if (added?.id) await supabase.from("dine_in_tab_items").delete().eq("id", added.id as string).is("sent_order_id", null);
    return fail(`${line.name} was not added — this table was closed a moment ago. Open it again and re-add it.`, "tab_closed");
  }

  revalidatePath("/admin/orders/tables");
  return { ok: true };
}

/**
 * Changes an unsent line. Quantity 0 removes it.
 *
 * The `is("sent_order_id", null)` on every write is the guard: if the round
 * went to the kitchen between the screen rendering and the tap landing, the
 * update matches nothing and the waiter is told, instead of silently editing
 * food that is already in the pan.
 */
export async function updateTabItem(input: {
  lineId: string;
  locationId: string;
  qty: number;
  notes?: string;
}): Promise<{ ok: true } | Fail> {
  await requireCapability("orders");
  const supabase = getServiceClient();
  if (!supabase) return fail("Database not connected.");
  if (input.qty < 0 || input.qty > 50) return fail("That quantity does not look right.");

  // Which tab this line is on decides who may touch it — not the tablet.
  const { data: owner, error: ownerError } = await supabase
    .from("dine_in_tab_items").select("tab_id").eq("id", input.lineId).maybeSingle();
  if (ownerError) {
    console.error("[tab] could not read the line", ownerError.message);
    return fail("That line could not be changed — please try again.");
  }
  if (!owner) return fail("That line is no longer on this table.");
  const auth = await authorizeTab(supabase, owner.tab_id as string, input.locationId);
  if (!auth.ok) return auth;

  if (input.qty === 0) {
    const { data, error } = await supabase
      .from("dine_in_tab_items").delete()
      .eq("id", input.lineId).is("sent_order_id", null).select("id");
    if (error) {
      console.error("[tab] could not remove the line", error.message);
      return fail("That line could not be removed — please try again.");
    }
    if (!data?.length) return fail("That has already gone to the kitchen. Use Cancel instead.", "already_sent");
  } else {
    const { data, error } = await supabase
      .from("dine_in_tab_items")
      .update({ qty: input.qty, notes: input.notes?.trim() || null })
      .eq("id", input.lineId).is("sent_order_id", null).select("id");
    if (error) {
      console.error("[tab] could not change the line", error.message);
      return fail("That line could not be changed — please try again.");
    }
    if (!data?.length) return fail("That has already gone to the kitchen and can no longer be changed.", "already_sent");
  }

  revalidatePath("/admin/orders/tables");
  return { ok: true };
}

/**
 * Sends everything not yet sent, as one order.
 *
 * Reuses placeDineInOrder, so the kitchen ticket, the daily number, the
 * Telegram alert and every report behave exactly as they already do. The
 * lines are then stamped with the order that carried them — and the stamp is
 * counted, because a stamp that missed a line is that dish cooked twice on
 * the next round and charged twice on the bill.
 */
export async function sendRound(input: {
  tabId: string;
  locationId: string;
  locationSlug: string;
}): Promise<{ ok: true; code: string; totalPence: number } | Fail> {
  await requireCapability("orders");
  const supabase = getServiceClient();
  if (!supabase) return fail("Database not connected.");

  const auth = await authorizeTab(supabase, input.tabId, input.locationId);
  if (!auth.ok) return auth;

  const tab = await getTab(input.tabId);
  if (!tab) return fail("That table is no longer open.", "tab_closed");
  const unsent = tab.lines.filter((l) => !l.sentOrderId && !l.voidedAt);
  if (!unsent.length) return fail("Everything on this table has already gone to the kitchen.");
  const unsentIds = unsent.map((l) => l.id);

  const placed = await placeDineInOrder({
    locationId: auth.locationId,
    locationSlug: input.locationSlug,
    tableNumber: tab.tableName,
    lines: unsent.map((l) => ({
      itemId: l.itemId,
      modifierIds: l.modifiers.map((m) => m.id),
      modifierNames: l.modifiers.map((m) => m.name),
      qty: l.qty,
      notes: l.notes ?? undefined,
    })),
    // Derived, never taken from the tablet: see roundKey.
    idempotencyKey: roundKey(input.tabId, unsentIds),
  });
  if (!placed.ok) {
    // The key follows the dishes, so an attempt that died half-made cannot be
    // retried by tapping again — the same dishes produce the same key. Say
    // what actually clears it instead of leaving them tapping.
    return fail(
      `${placed.error} These dishes are still waiting. Check Live orders first; if the order is not there, bin one of these lines and add it again, then send.`,
    );
  }

  // Stamp only the lines this round carried, and only while they are still
  // unsent. Anything added while the send was in flight stays unsent and
  // goes with the next round.
  const { data: stamped, error } = await supabase
    .from("dine_in_tab_items")
    .update({ sent_order_id: placed.orderId })
    .in("id", unsentIds)
    .is("sent_order_id", null)
    .select("id");

  const stampedIds = (stamped ?? []).map((r) => r.id as string);
  const missed = unsentIds.filter((id) => !stampedIds.includes(id));
  if (error || missed.length > 0) {
    // A line we did not stamp is not automatically a failure: the other
    // tablet sending the same round derives the SAME key, lands on the SAME
    // order, and whichever of the two got there first stamped these rows
    // with exactly this order id. So look, rather than guess.
    const { data: check, error: checkError } = await supabase
      .from("dine_in_tab_items").select("id, sent_order_id").in("id", missed);
    const loose = looseAfterStamp(
      unsentIds,
      stampedIds,
      (check ?? []).map((r) => ({ id: r.id as string, sentOrderId: (r.sent_order_id as string | null) ?? null })),
      placed.orderId,
    );

    if (error || checkError || loose.length > 0) {
      // The kitchen has the food. Telling the waiter to "send again" here is
      // how the same dish gets cooked twice and billed twice, so the one
      // thing this message must not do is invite a retry.
      const n = loose.length || missed.length;
      console.error("[tab] order", placed.orderId, "placed but", n, "lines were not stamped", error?.message ?? checkError?.message ?? "");
      return fail(
        `Order ${placed.code} is with the kitchen and the food is being cooked. ${n} ${n === 1 ? "dish" : "dishes"} on this table did not update. Do NOT send again — reload, and if they still show as waiting, tell a manager.`,
      );
    }
  }

  revalidatePath("/admin/orders/tables");
  return { ok: true, code: placed.code, totalPence: placed.totalPence };
}

/**
 * Cancels a dish the kitchen already has.
 *
 * The line is kept and marked, never deleted: the kitchen cooked it, and both
 * the bill and the evening's record need to show it happened. The kitchen is
 * told over Telegram because the print agent prints orders it polls, and a
 * cancellation is not an order.
 *
 * Whether that message actually went out is written down, because no screen
 * may claim the kitchen knows when it does not.
 */
export async function voidTabItem(input: { lineId: string; locationId: string }): Promise<{ ok: true } | Fail> {
  await requireCapability("orders");
  const supabase = getServiceClient();
  if (!supabase) return fail("Database not connected.");

  const { data: owner, error: ownerError } = await supabase
    .from("dine_in_tab_items").select("tab_id").eq("id", input.lineId).maybeSingle();
  if (ownerError) {
    console.error("[tab] could not read the line", ownerError.message);
    return fail("That line could not be cancelled — please try again.");
  }
  if (!owner) return fail("That line is no longer on this table.");
  const auth = await authorizeTab(supabase, owner.tab_id as string, input.locationId);
  if (!auth.ok) return auth;

  const { data, error } = await supabase
    .from("dine_in_tab_items")
    .update({ voided_at: new Date().toISOString(), voided_by: auth.ctx.userId })
    .eq("id", input.lineId)
    .is("voided_at", null)
    .select("name, qty, tab_id, sent_order_id")
    .maybeSingle();
  if (error) {
    console.error("[tab] could not cancel the line", error.message);
    return fail("That line could not be cancelled — please try again.");
  }
  if (!data) {
    // Already cancelled — but a second tap is usually a waiter checking that
    // the first one took. If the kitchen was never told, that is still the
    // live problem and must come back just as loudly as the first time;
    // answering "already cancelled" would read as "handled".
    const { data: prior } = await supabase
      .from("dine_in_tab_items").select("sent_order_id, name, qty").eq("id", input.lineId).maybeSingle();
    if (prior?.sent_order_id) {
      const told = await voidNotified(supabase, input.lineId);
      if (told !== true) {
        return kitchenNotTold(`${prior.qty} × ${prior.name} is off the bill, but the kitchen was NOT told. Go and tell them.`);
      }
    }
    return fail("That line has already been cancelled.", "already_cancelled");
  }

  // Only worth telling the kitchen about food it was actually given.
  if (data.sent_order_id) {
    const tab = await getTab(data.tab_id as string);
    const chatId = restaurantChatId();
    if (!isTelegramConfigured() || !chatId) {
      return kitchenNotTold(`${data.qty} × ${data.name} is off the bill, but the kitchen was NOT told. Go and tell them.`);
    }
    try {
      await sendTelegramMessage({
        chatId,
        text: `<b>CANCEL — ${tab?.tableName ?? "Table"}</b>\n${data.qty} × ${data.name}\nDo not cook / do not send.`,
      });
    } catch (e) {
      // The line is cancelled either way. Losing the message must not leave
      // the bill wrong too, so this is logged and not thrown.
      console.error("[tab] could not tell the kitchen about a cancellation", e);
      return kitchenNotTold(`${data.qty} × ${data.name} is off the bill, but the kitchen was NOT told. Go and tell them.`);
    }
    // It went. Write that down, so the line can say so and a second tablet
    // is not sent to the pass for a message that already arrived. Tolerated
    // rather than checked: on a database where 0044 has not run this fails,
    // and a line that reads "Cancelled" without the claim is the safe side.
    await supabase
      .from("dine_in_tab_items")
      .update({ void_notified_at: new Date().toISOString() })
      .eq("id", input.lineId);
  }

  revalidatePath("/admin/orders/tables");
  return { ok: true };
}

/** Closes the table. Refuses while the kitchen is owed a round. */
export async function closeTab(input: { tabId: string; locationId: string }): Promise<{ ok: true; totalPence: number } | Fail> {
  await requireCapability("orders");
  const supabase = getServiceClient();
  if (!supabase) return fail("Database not connected.");

  const auth = await authorizeTab(supabase, input.tabId, input.locationId);
  if (!auth.ok) return auth;

  const tab = await getTab(input.tabId);
  if (!tab) return fail("That table is already closed.", "tab_closed");
  const unsent = tab.lines.filter((l) => !l.sentOrderId && !l.voidedAt);
  if (unsent.length) return fail(`${unsent.length} ${unsent.length === 1 ? "dish has" : "dishes have"} not gone to the kitchen. Send or remove them first.`, "unsent_remain");

  const totalPence = tab.lines.reduce((s, l) => s + (l.voidedAt ? 0 : l.unitPence * l.qty), 0);

  const closedAt = new Date().toISOString();
  const { data, error } = await supabase
    .from("dine_in_tabs")
    .update({ status: "closed", closed_at: closedAt, closed_by: auth.ctx.userId })
    .eq("id", input.tabId).eq("status", "open").select("id");
  if (error || !data?.length) {
    console.error("[tab] could not close the tab", error?.message);
    return fail("The table could not be closed — please try again.");
  }

  // The unsent check above read the tab a moment ago, and a moment is all the
  // other tablet needs to add a dessert. Look again now the tab is shut: a
  // dish that slipped through that gap would never be sent, never be billed,
  // and disappear from every screen.
  const { data: loose, error: looseError } = await supabase
    .from("dine_in_tab_items")
    .select("id, name, qty")
    .eq("tab_id", input.tabId)
    .is("sent_order_id", null)
    .is("voided_at", null);

  if (looseError || (loose?.length ?? 0) > 0) {
    // Put the table back exactly as it was, and only if nothing else has
    // claimed it meanwhile. Matching closed_at makes this our own close we
    // are undoing, not somebody else's.
    const { data: reopened } = await supabase
      .from("dine_in_tabs")
      .update({ status: "open", closed_at: null, closed_by: null })
      .eq("id", input.tabId).eq("status", "closed").eq("closed_at", closedAt).select("id");

    if (looseError) {
      console.error("[tab] could not re-check for unsent lines while closing", looseError.message);
      if (reopened?.length) return fail("The table could not be closed — please try again.");
      return fail("The table is closed, but its dishes could not be checked. Look at it in Live orders before the guests leave.");
    }
    const names = (loose ?? []).map((l) => `${l.qty} × ${l.name}`).join(", ");
    if (reopened?.length) {
      return fail(`${names} arrived while you were closing, and the kitchen has not got it. The table is still open — send or bin it first.`, "unsent_remain");
    }
    return fail(`${names} arrived while this table was closing and never reached the kitchen. The table is closed. Tell a manager before the guests leave.`);
  }

  revalidatePath("/admin/orders/tables");
  return { ok: true, totalPence };
}
