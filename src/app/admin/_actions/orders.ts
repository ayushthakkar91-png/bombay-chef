"use server";

import { revalidatePath } from "next/cache";
import { rateLimit } from "@/lib/ratelimit";

import { getUserClient, getServiceClient } from "@/lib/supabase/clients";
import { requireRole } from "@/lib/auth/dal";
import { flags } from "@/lib/flags";
import { type ActionState, fail, ok, str } from "@/lib/admin/validation";
import { ORDER_TRANSITIONS, type OrderStatus } from "@/lib/ordering/constants";
import { enqueueOrderEmail, STATUS_EMAIL } from "@/lib/ordering/notify";
import { isStripeConfigured, createRefund } from "@/lib/stripe/client";
import { reverseEarnForOrder } from "@/lib/loyalty/service";

function revalidateOrders() {
  revalidatePath("/admin/orders");
  revalidatePath("/admin/orders/live");
  revalidatePath("/admin/orders/history");
}


/** Advance an order's status (accept / preparing / ready / out / completed / cancel-unpaid). */
export async function setOrderStatus(_p: ActionState, form: FormData): Promise<ActionState> {
  const id = str(form, "id");
  const locationId = str(form, "locationId");
  const next = str(form, "status") as OrderStatus;
  const current = str(form, "current") as OrderStatus;
  if (!id || !locationId) return fail("Missing order.");

  await requireRole("staff", locationId);

  if (!ORDER_TRANSITIONS[current]?.includes(next)) {
    return fail(`Can't move a ${current} order to ${next}.`);
  }

  const supabase = await getUserClient();
  if (!supabase) return fail("Database not connected.");

  // Cancelling a PAID order does not return the money — that happens in Stripe.
  if (next === "cancelled") {
    const { data: pay } = await supabase.from("payments").select("status").eq("order_id", id).maybeSingle();
    // Refunds are issued in the Stripe dashboard, so admin cannot both cancel and
    // return the money. Cancelling a paid order is still allowed — a kitchen must
    // be able to clear an order it cannot fulfil — but only with an explicit
    // acknowledgement that the customer has not been refunded by doing so.
    if (pay?.status === "succeeded" && str(form, "acknowledgeNoRefund") !== "yes") {
      return fail("This order is paid. Cancelling does not refund the customer — refund it in Stripe.");
    }
  }

  const { error } = await supabase.from("orders").update({ status: next }).eq("id", id);
  if (error) return fail(error.message);

  // F5: a cancelled (unpaid) order frees its promo code. release_promo is a
  // SECURITY DEFINER function with EXECUTE revoked from authenticated, so it must
  // be called with the service client, not the RLS user client.
  if (next === "cancelled") {
    const service = getServiceClient();
    if (service) await service.rpc("release_promo", { p_order_id: id });
  }

  const tmpl = STATUS_EMAIL[next];
  if (tmpl) await enqueueOrderEmail(id, tmpl);

  revalidateOrders();
  return ok(`Order ${next.replace(/_/g, " ")}.`);
}

/** Requeue a dead-lettered (failed) notification for an order so it retries now. */
export async function retryOrderNotification(_p: ActionState, form: FormData): Promise<ActionState> {
  if (!(await rateLimit("admin-notify-retry", { limit: 20, windowSec: 60, failClosed: true })).ok) {
    return fail("Too many retries — wait a moment.");
  }
  const orderId = str(form, "orderId");
  const locationId = str(form, "locationId");
  if (!orderId || !locationId) return fail("Missing order.");

  await requireRole("staff", locationId);
  const service = getServiceClient();
  if (!service) return fail("Database not connected.");

  // Scope: only this order's failed notifications, and only if the order is at a
  // location the staffer manages (re-checked here defensively).
  const { data: order } = await service.from("orders").select("id, location_id").eq("id", orderId).maybeSingle();
  if (!order || order.location_id !== locationId) return fail("Order not found for this location.");

  await service
    .from("notifications")
    .update({ status: "queued", attempts: 0, send_after: new Date().toISOString(), last_error: null })
    .eq("order_id", orderId)
    .eq("status", "failed");

  revalidateOrders();
  return ok("Notification requeued — it will retry within a minute.");
}

/** Refund (full or partial) via Stripe, then mark the order refunded on full. */
export async function refundOrder(_p: ActionState, form: FormData): Promise<ActionState> {
  // Refunds belong in Stripe, where they are logged against a named Stripe user.
  //
  // OrderActions already hides the button behind this flag, but hiding a button
  // does not disable a Server Action: it is an HTTP endpoint, and a manager who
  // can post to it reaches this code whether or not the button ever rendered.
  // So the gate lives here too, where the money actually moves.
  //
  // Everything below is untouched, so setting NEXT_PUBLIC_FEATURE_ADMIN_REFUNDS
  // to "true" restores admin refunds exactly as they were.
  if (!flags.adminRefunds) {
    return fail("Refunds are issued from the Stripe dashboard, not from here.");
  }

  if (!(await rateLimit("admin-refund", { limit: 10, windowSec: 300, failClosed: true })).ok) {
    return fail("Too many refunds in a row — wait a few minutes.");
  }
  const id = str(form, "id");
  const locationId = str(form, "locationId");
  const amtRaw = str(form, "amountGbp"); // pounds from the admin form; blank = full
  const amountPence = amtRaw ? Math.round(parseFloat(amtRaw) * 100) : null;
  const reason = str(form, "reason") || "requested_by_customer";
  if (!id || !locationId) return fail("Missing order.");
  if (amtRaw && (!Number.isFinite(amountPence) || (amountPence as number) <= 0)) return fail("Enter a valid refund amount.");

  const ctx = await requireRole("location_manager", locationId);
  const supabase = await getUserClient();
  const service = getServiceClient();
  if (!supabase || !service) return fail("Database not connected.");

  const { data: payment } = await supabase
    .from("payments")
    .select("id, provider_payment_intent, amount_pence, status")
    .eq("order_id", id)
    .maybeSingle();

  if (!payment || payment.status !== "succeeded") {
    return fail("No captured payment to refund. Cancel the order instead.");
  }

  const paid = payment.amount_pence as number;
  const full = amountPence == null || amountPence >= paid;
  const refundAmount = full ? paid : amountPence;
  if (refundAmount <= 0) return fail("Refund amount must be greater than zero.");

  let providerRefundId: string | null = null;
  if (isStripeConfigured() && payment.provider_payment_intent) {
    try {
      const r = await createRefund({
        paymentIntentId: payment.provider_payment_intent as string,
        amountPence: full ? undefined : refundAmount,
        reason,
      });
      providerRefundId = r.id;
    } catch (e) {
      return fail(`Stripe refund failed: ${String(e).slice(0, 160)}`);
    }
  }

  await service.from("refunds").insert({
    payment_id: payment.id,
    amount_pence: refundAmount,
    reason,
    actor_id: ctx.userId,
    provider_refund_id: providerRefundId,
  });
  await supabase.from("payments").update({ status: full ? "refunded" : "partially_refunded" }).eq("id", payment.id);

  if (full) {
    await supabase.from("orders").update({ status: "refunded" }).eq("id", id);
    await enqueueOrderEmail(id, "order_cancelled");
    await reverseEarnForOrder(id); // claw back loyalty points earned on this order
    await service.rpc("release_promo", { p_order_id: id }); // free the promo on a full refund
  }

  await service.from("audit_log").insert({
    actor_id: ctx.userId,
    action: "order.refund",
    entity: "orders",
    entity_id: id,
    location_id: locationId,
    after: { amount_pence: refundAmount, full, provider_refund_id: providerRefundId },
  });

  revalidateOrders();
  return ok(full ? "Order refunded." : `Refunded £${(refundAmount / 100).toFixed(2)}.`);
}

/**
 * Permanently remove an order.
 *
 * Deliberately limited to orders that were never paid: cancelled ones, and
 * baskets abandoned before payment. A paid order is the record of money you
 * took — deleting it would leave the payment in Stripe with nothing on this
 * side to reconcile against, and your sales figures would quietly stop
 * matching your bank. Those get cancelled or refunded, never deleted.
 *
 * order_items, payments and order_events cascade; loyalty and marketing rows
 * keep their history with the order id nulled.
 */
export async function deleteOrder(_p: ActionState, form: FormData): Promise<ActionState> {
  const id = str(form, "id");
  const locationId = str(form, "locationId");
  if (!id || !locationId) return fail("Missing order.");

  await requireRole("restaurant_manager", locationId);

  if (!(await rateLimit("admin-order-delete", { limit: 20, windowSec: 300, failClosed: true })).ok) {
    return fail("Too many deletions in a row — wait a few minutes.");
  }

  const supabase = await getUserClient();
  if (!supabase) return fail("Database not connected.");

  // Never delete something that took money.
  const { data: order } = await supabase
    .from("orders")
    .select("status")
    .eq("id", id)
    .eq("location_id", locationId)
    .maybeSingle();
  if (!order) return fail("Order not found.");

  const deletable = order.status === "cancelled" || order.status === "pending_payment";
  if (!deletable) {
    return fail("Only cancelled or unpaid orders can be deleted — cancel it first, and refund in Stripe if money was taken.");
  }

  const { data: pay } = await supabase.from("payments").select("status").eq("order_id", id).maybeSingle();
  if (pay?.status === "succeeded") {
    return fail("That order was paid. Refund it in Stripe rather than deleting the record.");
  }

  const { error } = await supabase.from("orders").delete().eq("id", id).eq("location_id", locationId);
  if (error) return fail(error.message);

  revalidateOrders();
  return ok("Order deleted.");
}
