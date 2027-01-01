"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";

import { getServiceClient } from "@/lib/supabase/clients";
import { requireRole, requireCapability } from "@/lib/auth/dal";
import { priceCart, type PriceResult } from "@/lib/ordering/pricing";
import { confirmPaidOrder } from "@/lib/ordering/confirm";
import { recordOrderEvent } from "@/lib/ordering/events";
import { validateDineInOrder, type DineInOrderInput } from "@/lib/ordering/dine-in";
import { dispatchDue } from "@/lib/notifications/outbox";
import { dispatchTelegramDue } from "@/lib/notifications/telegram-dispatch";
import type { CartLineInput } from "@/lib/ordering/types";

/**
 * Table orders taken by a waiter.
 *
 * The sibling of placePhoneOrder: same pricing, same confirmation, same ticket.
 * Stored as a collection order with source "dine_in", because a third
 * fulfilment value would reach the website's delivery and payment branches.
 * None of the website's opening-hours or pause gates apply — those stop the
 * public ordering, and must never stop a seated table reaching the kitchen.
 */

export type DineInOrderResult =
  | { ok: true; orderId: string; code: string; dailySeq: number | null; totalPence: number }
  | { ok: false; error: string };

/** Live totals while the waiter builds the order. */
export async function priceDineInOrder(input: {
  locationId: string;
  locationSlug: string;
  lines: CartLineInput[];
}): Promise<PriceResult> {
  await requireCapability("orders");
  await requireRole("staff", input.locationId);
  return priceCart(input.locationId, "collection", input.lines, null, null, 0, true);
}

export async function placeDineInOrder(input: DineInOrderInput): Promise<DineInOrderResult> {
  await requireCapability("orders");
  const ctx = await requireRole("staff", input.locationId);
  const supabase = getServiceClient();
  if (!supabase) return { ok: false, error: "Database not connected." };

  const invalid = validateDineInOrder(input);
  if (invalid) return { ok: false, error: invalid };
  const tableNumber = input.tableNumber.trim();

  // ---- The same arithmetic as the website -------------------------------
  const price = await priceCart(input.locationId, "collection", input.lines, null, null, 0, true);
  if (!price.ok) return { ok: false, error: price.error };

  // ---- A double-tap places one order, not two --------------------------
  const { data: existing } = await supabase
    .from("orders")
    .select("id, code, status, daily_seq, total_pence")
    .eq("idempotency_key", input.idempotencyKey)
    .maybeSingle();
  if (existing) {
    // An attempt that failed part-way is cancelled or still unconfirmed, and
    // must not be handed back as a success — the kitchen never saw it.
    if (existing.status === "cancelled" || existing.status === "pending_payment") {
      return { ok: false, error: "That attempt did not go through. Send the order again." };
    }
    return { ok: true, orderId: existing.id as string, code: existing.code as string, dailySeq: (existing.daily_seq as number | null) ?? null, totalPence: existing.total_pence as number };
  }

  // ---- The order itself ---------------------------------------------------
  const { data: order, error } = await supabase
    .from("orders")
    .insert({
      location_id: input.locationId,
      customer_id: null,
      idempotency_key: input.idempotencyKey,
      fulfilment: "collection",
      status: "pending_payment",
      source: "dine_in",
      table_number: tableNumber,
      taken_by: ctx.userId,
      taken_by_name: ctx.fullName ?? ctx.email ?? "staff",
      // "Placed, money not yet taken". The table settles afterwards by cash or
      // card machine, and the app cannot know which.
      payment_method: "cash",
      subtotal_pence: price.subtotalPence,
      discount_pence: price.discountPence,
      delivery_fee_pence: price.deliveryFeePence,
      total_pence: price.totalPence,
      promo_code: null,
      gift_card_id: null,
      gift_card_pence: 0,
      prep_time_min: price.etaMin,
      scheduled_for: null,
      delivery_address: null,
      // The name field is what the ticket and the order lists lead with.
      contact_name: `Table ${tableNumber}`,
      contact_email: null,
      contact_phone: null,
      notes: input.notes?.trim() || null,
      marketing_opt_in: false,
    })
    .select("id, code")
    .single();

  if (error || !order) {
    console.error("[dine-in-order] could not create order", error);
    return { ok: false, error: "The order could not be saved — please try again." };
  }
  const orderId = order.id as string;

  await recordOrderEvent(orderId, "ORDER_CREATED", {
    source: "dine_in",
    tableNumber,
    takenBy: ctx.fullName ?? ctx.email,
  });

  const { error: itemsError } = await supabase.from("order_items").insert(
    price.lines.map((l) => ({
      order_id: orderId,
      item_id: l.itemId,
      name: l.name,
      unit_price_pence: l.unitPence,
      qty: l.qty,
      modifiers: l.modifiers.map((m) => ({ id: m.id, name: m.name, price_delta_pence: m.pricePence })),
      line_total_pence: l.lineTotalPence,
      notes: l.notes ?? null,
    })),
  );
  if (itemsError) {
    // No ticket for an order with no dishes on it. Cancel rather than leave a
    // blank order in the kitchen's list.
    console.error("[dine-in-order] could not save order lines", itemsError);
    await supabase.from("orders").update({ status: "cancelled" }).eq("id", orderId);
    return { ok: false, error: "The dishes could not be saved — please try again." };
  }

  // ---- Confirm: same path as a cash order -------------------------------
  // This is what prints the kitchen ticket and fires the Telegram alert.
  const confirmed = await confirmPaidOrder(orderId, {
    method: "cash",
    amountPence: price.totalPence,
    paymentIntent: null,
  });
  if (!confirmed) {
    console.error("[dine-in-order] could not confirm order", orderId);
    return { ok: false, error: "The order was saved but could not be confirmed. Check Live orders." };
  }

  // No Stripe webhook is coming to flush the outbox, so do it now.
  after(async () => { await Promise.allSettled([dispatchDue(), dispatchTelegramDue()]); });

  // The order is placed whatever this returns; a failure only costs the number
  // on the confirmation screen, but it should not be silent.
  const { data: placed, error: seqError } = await supabase.from("orders").select("daily_seq").eq("id", orderId).maybeSingle();
  if (seqError) console.error("[dine-in-order] could not read daily_seq", seqError.message);

  revalidatePath("/admin/orders");
  revalidatePath("/admin/orders/live");
  return { ok: true, orderId, code: order.code as string, dailySeq: (placed?.daily_seq as number | null) ?? null, totalPence: price.totalPence };
}
