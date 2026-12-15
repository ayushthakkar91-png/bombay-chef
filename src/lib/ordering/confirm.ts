import "server-only";

import { getServiceClient } from "@/lib/supabase/clients";
import { enqueueOrderEmail } from "@/lib/ordering/notify";
import { ADMIN_NOTIFY_EMAIL } from "@/lib/email/provider";
import { earnForOrder } from "@/lib/loyalty/service";
import { subscribeContact } from "@/lib/marketing/contacts";
import { debitGiftCard } from "@/lib/giftcards/service";
import { enqueueOrderTelegram } from "@/lib/ordering/telegram-notify";
import { recordOrderEvent } from "@/lib/ordering/events";
import { getAutoAccept } from "@/lib/repositories/ordering-status";
import { flags } from "@/lib/flags";

/**
 * Finalise an order once payment is secured. Extracted from the Stripe webhook
 * so it can be shared by the webhook (card) AND the gift-card-fully-covered path
 * (no Stripe). Idempotent via the atomic status claim — behaviour for ordinary
 * card orders is unchanged.
 */
export async function confirmPaidOrder(
  orderId: string,
  opts: { paymentIntent?: string | null; amountPence: number; method: string },
): Promise<boolean> {
  const supabase = getServiceClient();
  if (!supabase) return false;

  // Atomic claim — only one caller (webhook retry / direct) wins.
  const { data: claimed } = await supabase
    .from("orders")
    .update({ status: "paid", placed_at: new Date().toISOString() })
    .eq("id", orderId)
    .eq("status", "pending_payment")
    .select("id, location_id, promo_code, gift_card_id, gift_card_pence")
    .maybeSingle();
  if (!claimed) return false;

  const { error: paymentError } = await supabase.from("payments").insert({
    order_id: orderId,
    // Cash is taken at the counter or the door, so it is neither Stripe nor a
    // gift card. Recording it honestly keeps the sales report truthful about
    // what actually cleared a card processor.
    // "terminal" is a card taken on the shop's own machine for a phone or
    // walk-in order: paid, but never through Stripe, and the sales report
    // must not say it was.
    provider: opts.method === "gift_card" ? "gift_card" : opts.method === "cash" ? "cash" : opts.method === "terminal" ? "terminal" : "stripe",
    provider_payment_intent: opts.paymentIntent ?? null,
    amount_pence: opts.amountPence,
    currency: "gbp",
    method: opts.method,
    status: "succeeded",
  });
  if (paymentError) {
    // The money is taken (or owed, for cash) either way — the order stays
    // paid. But an order with no payment row is invisible to the sales report
    // and tells the kitchen nothing about who still owes money, so it must not
    // pass in silence.
    console.error("[confirm] payment row could not be written", { orderId, method: opts.method, paymentError });
  }

  // Gift card partial-balance redemption. The card was NOT reserved at order
  // create (unlike the fully-covered path), so its balance may have been drained
  // by a concurrent order in the meantime. debitGiftCard returns ok:false when it
  // could not take the FULL requested amount — that means this order is
  // under-covered (customer paid the card leg on Stripe but the gift-card leg
  // fell short). We must NOT silently absorb the shortfall: flag it for staff /
  // refund reconciliation. The order stays paid (the Stripe leg cleared) but the
  // gap is now visible instead of being a free double-spend of the card balance.
  if (claimed.gift_card_id && (claimed.gift_card_pence as number) > 0) {
    const expected = claimed.gift_card_pence as number;
    const debit = await debitGiftCard(claimed.gift_card_id as string, expected, orderId);
    if (!debit.ok) {
      await recordOrderEvent(orderId, "GIFT_CARD_SHORTFALL", {
        giftCardId: claimed.gift_card_id,
        expectedPence: expected,
        debitedPence: debit.debitedPence,
        shortfallPence: expected - debit.debitedPence,
      });
    }
  }

  // Promo usage is reserved atomically at order-create (reserve_promo, F5) and
  // promo_codes.used_count is kept in sync by the promo_redemptions trigger, so
  // there is no non-atomic read-then-write increment to do here.

  await recordOrderEvent(orderId, "PAYMENT_CONFIRMED", { method: opts.method, amountPence: opts.amountPence });
  await enqueueOrderEmail(orderId, "order_confirmation");
  await enqueueOrderEmail(orderId, "admin_new_order", undefined, ADMIN_NOTIFY_EMAIL);
  // Telegram order notification — persisted as an outbox job (channel 'telegram')
  // so a Telegram outage can never lose the order; the dispatcher retries.
  await enqueueOrderTelegram(orderId);
  await earnForOrder(orderId);

  if (flags.marketing) {
    const { data: m } = await supabase.from("orders").select("marketing_opt_in, contact_email, contact_name, customer_id").eq("id", orderId).maybeSingle();
    if (m?.marketing_opt_in && m.contact_email) {
      await subscribeContact(m.contact_email as string, {
        name: (m.contact_name as string) ?? undefined,
        customerId: (m.customer_id as string) ?? undefined,
        source: "checkout",
        sendWelcome: true,
      });
    }
  }

  // Branches that accept everything they are sent do not need the button.
  // This runs last, after the ticket and the notifications are already
  // queued off the back of "paid", so nothing downstream changes shape —
  // the order simply does not sit in an inbox waiting for a press.
  if (await getAutoAccept(claimed.location_id as string)) {
    const { error: acceptError } = await supabase
      .from("orders")
      .update({ status: "accepted" })
      .eq("id", orderId)
      // Only from paid. If staff got there first, or a refund or
      // cancellation has already landed, leave it alone.
      .eq("status", "paid");
    if (acceptError) {
      console.error("[confirm] auto-accept failed", { orderId, acceptError });
    } else {
      await recordOrderEvent(orderId, "ORDER_AUTO_ACCEPTED", {});
    }
  }

  return true;
}
