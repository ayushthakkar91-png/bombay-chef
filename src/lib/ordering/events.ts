import "server-only";

import { getServiceClient } from "@/lib/supabase/clients";

/**
 * Append-only order event log (audit trail). Distinct from notification status:
 * an order can be CONFIRMED while its Telegram notification is RETRYING. Writes
 * use the service client (order_events has no public insert policy). Best-effort
 * — a failed audit write must never break the order flow, so errors are
 * swallowed after logging.
 */

export type OrderEventType =
  | "ORDER_CREATED"
  | "CHECKOUT_SESSION_CREATED"
  | "PAYMENT_CONFIRMED"
  | "PAYMENT_RECONCILED"
  | "CHECKOUT_FAILED"
  | "PAYMENT_FAILED"
  | "PAYMENT_AMOUNT_MISMATCH"
  | "PAYMENT_REFUNDED"
  | "ORDER_STATUS_CHANGED"
  /** The branch has auto-accept on, so nobody pressed Accept for this one. */
  | "ORDER_AUTO_ACCEPTED"
  | "ORDER_CANCELLED"
  | "TELEGRAM_NOTIFICATION_CREATED"
  | "TELEGRAM_NOTIFICATION_SENT"
  | "TELEGRAM_NOTIFICATION_FAILED"
  // Historical. Nothing writes these any more — the Android terminal they woke
  // was retired — but order_events still holds rows carrying them, and reading
  // an order's history has to keep working.
  | "FCM_NOTIFICATION_CREATED"
  | "FCM_NOTIFICATION_SENT"
  | "FCM_NOTIFICATION_FAILED"
  | "STAFF_ACKNOWLEDGED"
  | "GIFT_CARD_SHORTFALL"
  | "POS_PRINTED"
  | "POS_PRINT_FAILED"
  | "POS_STATUS_CHANGED";

export async function recordOrderEvent(
  orderId: string,
  type: OrderEventType,
  data: Record<string, unknown> = {},
  actorId: string | null = null,
): Promise<void> {
  const supabase = getServiceClient();
  if (!supabase) return;
  try {
    await supabase.from("order_events").insert({ order_id: orderId, type, data, actor_id: actorId });
  } catch (err) {
    console.error(`[order_events] failed to record ${type} for ${orderId}:`, String(err).slice(0, 200));
  }
}
