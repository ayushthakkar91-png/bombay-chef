"use server";

import { revalidatePath } from "next/cache";

import { getServiceClient } from "@/lib/supabase/clients";
import { requireRole, requireCapability } from "@/lib/auth/dal";
import { priceCart } from "@/lib/ordering/pricing";
import { placeDineInOrder } from "./dine-in-orders";
import { getTab } from "@/lib/repositories/dine-in-tabs";
import { isTelegramConfigured, restaurantChatId, sendTelegramMessage } from "@/lib/notifications/telegram";
import { money } from "@/lib/format";

/**
 * A table's tab.
 *
 * The rule the whole file turns on: a line the kitchen has not seen is the
 * waiter's to change, and a line it has seen is not. `sent_order_id` is that
 * fact, so every write checks it rather than trusting the screen.
 */

type Fail = { ok: false; error: string; code?: "kitchen_not_told" };
const fail = (error: string): Fail => ({ ok: false, error });
/**
 * The one failure a waiter must not skim past: the bill is right but the
 * kitchen is still cooking a cancelled dish. The screen decides how loud to
 * be from this code, never from the wording — a reworded sentence would
 * otherwise silently downgrade the most important alert on the floor.
 */
const kitchenNotTold = (error: string): Fail => ({ ok: false, error, code: "kitchen_not_told" });

/** Opens the table's tab, or hands back the one already open on it. */
export async function openTab(input: { locationId: string; tableId: string }): Promise<{ ok: true; tabId: string } | Fail> {
  await requireCapability("orders");
  const ctx = await requireRole("staff", input.locationId);
  const supabase = getServiceClient();
  if (!supabase) return fail("Database not connected.");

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
    .insert({ location_id: input.locationId, table_id: input.tableId, opened_by: ctx.userId })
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
  const ctx = await requireRole("staff", input.locationId);
  const supabase = getServiceClient();
  if (!supabase) return fail("Database not connected.");
  if (input.qty < 1 || input.qty > 50) return fail("That quantity does not look right.");

  // Pricing this one line also checks the dish is still on sale and the
  // options belong to it — the same guard the website gets, not a second one.
  const priced = await priceCart(
    input.locationId, "collection",
    [{ itemId: input.itemId, modifierIds: input.modifierIds, modifierNames: input.modifierNames, qty: input.qty, notes: input.notes }],
    null, null, 0, true,
  );
  if (!priced.ok) return fail(priced.error);
  const line = priced.lines[0];
  if (!line) return fail("That dish could not be added.");

  const { error } = await supabase.from("dine_in_tab_items").insert({
    tab_id: input.tabId,
    item_id: line.itemId,
    name: line.name,
    unit_price_pence: line.unitPence,
    modifier_ids: line.modifiers.map((m) => m.id),
    modifier_names: line.modifiers.map((m) => m.name),
    qty: line.qty,
    notes: input.notes?.trim() || null,
    added_by: ctx.userId,
  });
  if (error) {
    console.error("[tab] could not add the dish", error.message);
    return fail("That dish could not be added — please try again.");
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
  await requireRole("staff", input.locationId);
  const supabase = getServiceClient();
  if (!supabase) return fail("Database not connected.");
  if (input.qty < 0 || input.qty > 50) return fail("That quantity does not look right.");

  if (input.qty === 0) {
    const { data, error } = await supabase
      .from("dine_in_tab_items").delete()
      .eq("id", input.lineId).is("sent_order_id", null).select("id");
    if (error) {
      console.error("[tab] could not remove the line", error.message);
      return fail("That line could not be removed — please try again.");
    }
    if (!data?.length) return fail("That has already gone to the kitchen. Use Cancel instead.");
  } else {
    const { data, error } = await supabase
      .from("dine_in_tab_items")
      .update({ qty: input.qty, notes: input.notes?.trim() || null })
      .eq("id", input.lineId).is("sent_order_id", null).select("id");
    if (error) {
      console.error("[tab] could not change the line", error.message);
      return fail("That line could not be changed — please try again.");
    }
    if (!data?.length) return fail("That has already gone to the kitchen and can no longer be changed.");
  }

  revalidatePath("/admin/orders/tables");
  return { ok: true };
}

/**
 * Sends everything not yet sent, as one order.
 *
 * Reuses placeDineInOrder, so the kitchen ticket, the daily number, the
 * Telegram alert and every report behave exactly as they already do. The
 * lines are then stamped with the order that carried them.
 */
export async function sendRound(input: {
  tabId: string;
  locationId: string;
  locationSlug: string;
  idempotencyKey: string;
}): Promise<{ ok: true; code: string; totalPence: number } | Fail> {
  await requireCapability("orders");
  await requireRole("staff", input.locationId);
  const supabase = getServiceClient();
  if (!supabase) return fail("Database not connected.");

  const tab = await getTab(input.tabId);
  if (!tab) return fail("That table is no longer open.");
  const unsent = tab.lines.filter((l) => !l.sentOrderId && !l.voidedAt);
  if (!unsent.length) return fail("Everything on this table has already gone to the kitchen.");

  const placed = await placeDineInOrder({
    locationId: input.locationId,
    locationSlug: input.locationSlug,
    tableNumber: tab.tableName,
    lines: unsent.map((l) => ({
      itemId: l.itemId,
      modifierIds: l.modifiers.map((m) => m.id),
      modifierNames: l.modifiers.map((m) => m.name),
      qty: l.qty,
      notes: l.notes ?? undefined,
    })),
    idempotencyKey: input.idempotencyKey,
  });
  if (!placed.ok) return fail(placed.error);

  // Stamp only the lines this round carried. Anything the waiter added while
  // the send was in flight stays unsent, and goes with the next round.
  const { error } = await supabase
    .from("dine_in_tab_items")
    .update({ sent_order_id: placed.orderId })
    .in("id", unsent.map((l) => l.id))
    .is("sent_order_id", null);
  if (error) {
    // The kitchen has the food. Saying "failed" here would have the waiter
    // send it twice, which is worse than a tab that looks unsent.
    console.error("[tab] order", placed.orderId, "placed but its lines were not stamped", error.message);
    return fail(`Order ${placed.code} is with the kitchen, but this table did not update. Reload before sending again.`);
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
 */
export async function voidTabItem(input: { lineId: string; locationId: string }): Promise<{ ok: true } | Fail> {
  await requireCapability("orders");
  const ctx = await requireRole("staff", input.locationId);
  const supabase = getServiceClient();
  if (!supabase) return fail("Database not connected.");

  const { data, error } = await supabase
    .from("dine_in_tab_items")
    .update({ voided_at: new Date().toISOString(), voided_by: ctx.userId })
    .eq("id", input.lineId)
    .is("voided_at", null)
    .select("name, qty, tab_id, sent_order_id")
    .maybeSingle();
  if (error) {
    console.error("[tab] could not cancel the line", error.message);
    return fail("That line could not be cancelled — please try again.");
  }
  if (!data) return fail("That line has already been cancelled.");

  // Only worth telling the kitchen about food it was actually given.
  if (data.sent_order_id) {
    const tab = await getTab(data.tab_id as string);
    const chatId = restaurantChatId();
    if (isTelegramConfigured() && chatId) {
      try {
        await sendTelegramMessage({
          chatId,
          text: `<b>CANCEL — ${tab?.tableName ?? "Table"}</b>\n${data.qty} × ${data.name}\nDo not cook / do not send.`,
        });
      } catch (e) {
        // The line is cancelled either way. Losing the message must not leave
        // the bill wrong too, so this is logged and not thrown.
        console.error("[tab] could not tell the kitchen about a cancellation", e);
        return kitchenNotTold("Cancelled on the bill, but the kitchen was NOT told. Go and tell them.");
      }
    } else {
      return kitchenNotTold("Cancelled on the bill, but the kitchen was NOT told. Go and tell them.");
    }
  }

  revalidatePath("/admin/orders/tables");
  return { ok: true };
}

/** Closes the table. Refuses while the kitchen is owed a round. */
export async function closeTab(input: { tabId: string; locationId: string }): Promise<{ ok: true; totalPence: number } | Fail> {
  await requireCapability("orders");
  const ctx = await requireRole("staff", input.locationId);
  const supabase = getServiceClient();
  if (!supabase) return fail("Database not connected.");

  const tab = await getTab(input.tabId);
  if (!tab) return fail("That table is already closed.");
  const unsent = tab.lines.filter((l) => !l.sentOrderId && !l.voidedAt);
  if (unsent.length) return fail(`${unsent.length} ${unsent.length === 1 ? "dish has" : "dishes have"} not gone to the kitchen. Send or remove them first.`);

  const totalPence = tab.lines.reduce((s, l) => s + (l.voidedAt ? 0 : l.unitPence * l.qty), 0);

  const { data, error } = await supabase
    .from("dine_in_tabs")
    .update({ status: "closed", closed_at: new Date().toISOString(), closed_by: ctx.userId })
    .eq("id", input.tabId).eq("status", "open").select("id");
  if (error || !data?.length) {
    console.error("[tab] could not close the tab", error?.message);
    return fail("The table could not be closed — please try again.");
  }

  revalidatePath("/admin/orders/tables");
  return { ok: true, totalPence };
}

/** The bill a waiter reads out. Money formatting lives with the screen. */
export async function tabBillTotal(tabId: string, locationId: string): Promise<string> {
  await requireCapability("orders");
  await requireRole("staff", locationId);
  const tab = await getTab(tabId);
  if (!tab) return money(0);
  return money(tab.lines.reduce((s, l) => s + (l.voidedAt ? 0 : l.unitPence * l.qty), 0));
}
