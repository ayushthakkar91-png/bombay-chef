"use server";

import { getServiceClient } from "@/lib/supabase/clients";
import { resumeDecision, IDEMPOTENCY_WINDOW_MS } from "@/lib/ordering/idempotency";
import { validateTip, MAX_TIP_PENCE } from "@/lib/ordering/tip";
import { dispatchDue } from "@/lib/notifications/outbox";
import { dispatchTelegramDue } from "@/lib/notifications/telegram-dispatch";
import { after } from "next/server";
import { checkForm } from "@/lib/antibot";
import { createHash } from "node:crypto";
import { priceCart, type PriceResult } from "@/lib/ordering/pricing";
import { checkDelivery, suggestNearestBranch, type DeliveryCheck, type BranchSuggestion } from "@/lib/ordering/delivery";
import { isStripeConfigured, createCheckoutSession } from "@/lib/stripe/client";
import { planRedemption, debitGiftCard } from "@/lib/giftcards/service";
import { confirmPaidOrder } from "@/lib/ordering/confirm";
import { getShoppingCustomer } from "@/lib/auth/customer";
import { isInternalOrdering } from "@/lib/ordering/routing";
import { getOrderingStatusBySlug } from "@/lib/repositories/ordering-status";
import { getOrderingHours, getOrderingOverrides } from "@/lib/repositories/ordering-hours";
import { closedMessage, isOpenAt, isValidSlot, slotsForToday } from "@/lib/ordering/hours";
import { recordOrderEvent } from "@/lib/ordering/events";
import type { CartLineInput } from "@/lib/ordering/types";
import type { Fulfilment } from "@/lib/ordering/constants";
import { rateLimit } from "@/lib/ratelimit";

import { EMAIL_RE } from "@/lib/patterns";

import { siteUrl } from "@/lib/format";

import { locationIdFromSlug } from "@/lib/locations";
import { headers } from "next/headers";

/**
 * Base URL for Stripe return links and order-tracking redirects. In local dev it
 * is the origin the request actually came from (http://localhost:3000), so a test
 * order returns to your machine instead of the live site NEXT_PUBLIC_SITE_URL
 * points at. In production it is ALWAYS the configured site URL — a
 * client-supplied Host header is never trusted there.
 */
async function checkoutBaseUrl(): Promise<string> {
  if (process.env.NODE_ENV !== "production") {
    const host = (await headers()).get("host");
    if (host && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return `http://${host}`;
  }
  return siteUrl();
}

/** Postcode → delivery availability + fee/min/ETA. */
export async function checkDeliveryAction(locationSlug: string, postcode: string): Promise<DeliveryCheck> {
  return checkDelivery(locationSlug, postcode);
}

/** Postcode → nearest branch that can serve it (multi-branch routing). */
export async function suggestBranchAction(postcode: string): Promise<BranchSuggestion | null> {
  return suggestNearestBranch(postcode);
}

/** Live, server-authoritative cart totals for the basket + checkout review. */
export async function priceCartAction(input: {
  locationSlug: string;
  fulfilment: Fulfilment;
  lines: CartLineInput[];
  promoCode?: string | null;
  /** Delivery postcode, if known — lets the cart show the real distance-tiered
   *  fee (£1/started mile) instead of the flat estimate. */
  postcode?: string | null;
}): Promise<PriceResult> {
  if (!isInternalOrdering(input.locationSlug)) return { ok: false, error: "Online ordering isn't available for that location." };
  const status = await getOrderingStatusBySlug(input.locationSlug);
  if (!status.accepting) return { ok: false, error: status.message?.trim() || "We're not accepting online orders right now." };
  const locationId = await locationIdFromSlug(input.locationSlug);
  if (!locationId) return { ok: false, error: "That location isn't available." };
  const customer = await getShoppingCustomer();
  // Resolve the tiered delivery fee from the postcode when we have one, so the
  // summary matches what checkout will charge.
  let deliveryFeeOverride: number | null = null;
  if (input.fulfilment === "delivery" && input.postcode?.trim()) {
    const check = await checkDelivery(input.locationSlug, input.postcode);
    if (check.served) deliveryFeeOverride = check.feePence ?? null;
  }
  return priceCart(locationId, input.fulfilment, input.lines, input.promoCode, customer?.userId ?? null, deliveryFeeOverride);
}

/**
 * How long before food can be ready: the kitchen's prep, plus the drive for a
 * delivery. Read from the branch so a change in admin takes effect at once.
 */
async function leadMinutesFor(locationId: string, fulfilment: Fulfilment): Promise<number> {
  const supabase = getServiceClient();
  if (!supabase) return fulfilment === "delivery" ? 45 : 20;
  const { data } = await supabase
    .from("locations")
    .select("prep_time_min, delivery_time_min")
    .eq("id", locationId)
    .maybeSingle();
  const prep = (data?.prep_time_min as number | null) ?? 20;
  const drive = (data?.delivery_time_min as number | null) ?? 25;
  return fulfilment === "delivery" ? prep + drive : prep;
}

export type OrderingWindow = {
  /** Can an order be placed for right now? */
  openNow: boolean;
  /** Why not, in words for the customer. Empty when open. */
  closedMessage: string;
  /** Times that can still be chosen today, as ISO instants. */
  slots: { value: string; label: string }[];
};

/**
 * When this branch can feed somebody today.
 *
 * Public: the menu and checkout both need it, and it gives away nothing a
 * customer could not read off the door.
 */
export async function orderingWindowAction(locationSlug: string, fulfilment: Fulfilment): Promise<OrderingWindow> {
  const locationId = await locationIdFromSlug(locationSlug);
  if (!locationId) return { openNow: false, closedMessage: "That location isn't available.", slots: [] };

  const [hours, overrides] = await Promise.all([getOrderingHours(locationId), getOrderingOverrides(locationId)]);
  // No hours configured: the branch has never been set up, and refusing every
  // order would be a worse failure than taking one out of hours. A date
  // override still counts as set up — a branch closed for Christmas and
  // nothing else must not read as open all day.
  if (hours.length === 0 && overrides.length === 0) return { openNow: true, closedMessage: "", slots: [] };

  const now = new Date();
  const lead = await leadMinutesFor(locationId, fulfilment);
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" });

  return {
    openNow: isOpenAt(hours, now, fulfilment, overrides),
    closedMessage: isOpenAt(hours, now, fulfilment, overrides) ? "" : closedMessage(hours, now, fulfilment, overrides),
    slots: slotsForToday(hours, now, fulfilment, { leadMinutes: lead }, overrides).map((d) => ({
      value: d.toISOString(),
      label: fmt.format(d),
    })),
  };
}

export type CheckoutInput = {
  locationSlug: string;
  fulfilment: Fulfilment;
  lines: CartLineInput[];
  promoCode?: string | null;
  contact: { name: string; email: string; phone: string };
  deliveryAddress?: { line1: string; line2?: string; city: string; postcode: string };
  notes?: string;
  marketingOptIn?: boolean;
  giftCardCode?: string | null;
  /** Client-generated UUID, one per checkout attempt, stable across refresh/retry.
   *  Makes double-click / network-retry safe — the same key returns the same order. */
  idempotencyKey?: string | null;
  /** "card" (Stripe) or "cash" (paid on collection / to the driver). */
  paymentMethod?: "card" | "cash";
  /**
   * An optional tip for the delivery driver, in pence. Absent or 0 means no
   * tip. Checked server-side like every other figure: the browser proposes
   * it, this decides whether it is chargeable.
   */
  tipPence?: number | null;
  /**
   * A time the customer chose, as an ISO instant, or absent for "as soon as
   * you can". Validated against the branch's hours server-side — the slot list
   * came from a browser, and a browser can send anything.
   */
  scheduledFor?: string | null;
  /** Invisible bot checks; see src/lib/antibot.ts. */
  honeypot?: string | null;
  renderedAt?: string | number | null;
  elapsedMs?: number | string | null;
};

export type CheckoutResult =
  // Embedded Stripe Checkout: card entry stays on our site, mounted from this secret.
  | { ok: true; clientSecret: string }
  // Redirect: gift-card fully covers the order, or it's already paid → go to tracking.
  | { ok: true; url: string }
  | { ok: false; error: string };

/** Validate a gift card code at checkout and return its balance. */
export async function checkGiftCard(code: string): Promise<{ ok: boolean; balancePence?: number; error?: string }> {
  if (!(await rateLimit("gift-card-check", { limit: 10, windowSec: 60, failClosed: true })).ok) {
    return { ok: false, error: "Too many attempts. Please wait a moment and try again." };
  }
  if (!code?.trim()) return { ok: false };
  const plan = await planRedemption(code, 1_000_000);
  if ("error" in plan) return { ok: false, error: plan.error };
  return { ok: true, balancePence: plan.balancePence };
}

/**
 * Create a pending order + items from a server-priced cart and either open a
 * Stripe Checkout session or confirm it as cash.
 *
 * A card order is only marked paid by the webhook — never trust the client
 * redirect. Card data never touches us (PCI SAQ A).
 */
export async function createCheckout(input: CheckoutInput): Promise<CheckoutResult> {
  const res = await createCheckoutInner(input);
  // Log WHY a checkout was refused (the customer-facing message only — no PII),
  // so a failed "Pay" is diagnosable from the dev terminal / Vercel logs.
  if (!res.ok) console.warn(`[checkout] rejected: ${res.error}`);
  return res;
}

async function createCheckoutInner(input: CheckoutInput): Promise<CheckoutResult> {
  // Cash orders take no payment up front, so a fake one costs real food and a
  // real driver. They get the invisible bot checks and a tighter rate limit;
  // card orders are protected by the card itself.
  const cash = input.paymentMethod === "cash";
  if (cash) {
    const verdict = checkForm({ honeypot: input.honeypot, renderedAt: input.renderedAt, elapsedMs: input.elapsedMs });
    // An old page is a person, not a robot, and has to be told what to do.
    // "Please try again" on a stale form is advice that cannot work: trying
    // again from the same page produces the same refusal, for ever.
    if (verdict.kind === "stale") {
      return { ok: false, error: "This page has been open a while — please refresh it and place your order again." };
    }
    if (verdict.kind === "automated") {
      console.warn(`[checkout] dropped automated cash order: ${verdict.reason}`);
      return { ok: false, error: "We couldn't place that order — please try again." };
    }
    if (!(await rateLimit("checkout-cash", { limit: 3, windowSec: 600, failClosed: true })).ok) {
      return { ok: false, error: "Too many cash orders from here just now. Please pay by card, or call us." };
    }
  }
  if (!(await rateLimit("checkout", { limit: 10, windowSec: 60, failClosed: true })).ok) {
    return { ok: false, error: "Too many checkout attempts. Please wait a moment and try again." };
  }
  // Authoritative branch guard: only internal branches can create an order. This
  // is the real boundary — the page-level guards are convenience.
  if (!isInternalOrdering(input.locationSlug)) {
    return { ok: false, error: "Online ordering isn't available for that location." };
  }
  // Admin pause switch — no orders while paused (mirrors the /order/menu screen).
  const orderingStatus = await getOrderingStatusBySlug(input.locationSlug);
  if (!orderingStatus.accepting) {
    return { ok: false, error: orderingStatus.message?.trim() || "We're not accepting online orders right now." };
  }

  // Opening hours. The real boundary, not the screen: a form left open at
  // 17:00 can be submitted at 03:00, and until now it would have been taken.
  //
  // A scheduled order is allowed to arrive while we are closed — that is the
  // whole point of scheduling — but the TIME it asks for still has to be one
  // the kitchen offered.
  const hoursLocationId = await locationIdFromSlug(input.locationSlug);
  if (!hoursLocationId) return { ok: false, error: "That location isn't available." };
  const [hours, overrides] = await Promise.all([
    getOrderingHours(hoursLocationId),
    getOrderingOverrides(hoursLocationId),
  ]);
  if (hours.length > 0 || overrides.length > 0) {
    const now = new Date();
    const lead = await leadMinutesFor(hoursLocationId, input.fulfilment);
    const wanted = input.scheduledFor ? new Date(input.scheduledFor) : null;

    if (wanted) {
      if (Number.isNaN(wanted.getTime())) return { ok: false, error: "Please choose a time." };
      if (!isValidSlot(hours, now, wanted, input.fulfilment, { leadMinutes: lead }, overrides)) {
        return { ok: false, error: "That time is no longer available — please choose another." };
      }
    } else if (!isOpenAt(hours, now, input.fulfilment, overrides)) {
      return { ok: false, error: closedMessage(hours, now, input.fulfilment, overrides) };
    }
  }
  const name = input.contact?.name?.trim();
  const email = input.contact?.email?.trim();
  if (!name) return { ok: false, error: "Please enter your name." };
  if (!EMAIL_RE.test(email ?? "")) return { ok: false, error: "Please enter a valid email." };
  if (!input.contact?.phone?.trim()) return { ok: false, error: "Please enter a phone number." };

  if (!isStripeConfigured()) {
    return { ok: false, error: "Online payments aren't configured yet." };
  }

  const supabase = getServiceClient();
  if (!supabase) return { ok: false, error: "Ordering is temporarily unavailable." };

  // Idempotency: a retried submit with the same key (double-click, lost response,
  // WiFi→4G) must return the ORIGINAL order, never a duplicate or second charge.
  const idem = input.idempotencyKey?.trim() || null;
  if (idem) {
    const { data: existing } = await supabase
      .from("orders")
      .select("id, code, track_token, status, total_pence, gift_card_pence, created_at")
      .eq("idempotency_key", idem)
      // Only a recent key resumes an order; an older one starts a new one.
      .gte("created_at", new Date(Date.now() - IDEMPOTENCY_WINDOW_MS).toISOString())
      .maybeSingle();
    if (existing) {
      const resumed = await resumeExistingOrder(existing, cash);
      if (resumed) return resumed;
    }
  }

  const locationId = await locationIdFromSlug(input.locationSlug);
  if (!locationId) return { ok: false, error: "That location isn't available." };

  // Delivery must be to a served postcode. The tiered fee (£1/started mile) is
  // resolved here from the distance and passed to priceCart so the charged fee
  // matches the distance — never trust a client-sent fee.
  let deliveryFeeOverride: number | null = null;
  if (input.fulfilment === "delivery") {
    if (!input.deliveryAddress?.postcode || !input.deliveryAddress.line1 || !input.deliveryAddress.city) {
      return { ok: false, error: "Please enter your full delivery address." };
    }
    const check = await checkDelivery(input.locationSlug, input.deliveryAddress.postcode);
    if (!check.served) return { ok: false, error: check.error ?? "We don't deliver to that postcode." };
    deliveryFeeOverride = check.feePence ?? null;
  }

  // Resolve the signed-in customer (null for guests). Used to owner-scope personal
  // vouchers (F4), enforce per-customer promo limits (F5), and attribute loyalty.
  const customer = await getShoppingCustomer();
  const customerId = customer?.userId ?? null;

  // Authoritative pricing (delivery fee = the distance-tiered fee resolved above).
  const price = await priceCart(locationId, input.fulfilment, input.lines, input.promoCode, customerId, deliveryFeeOverride);
  if (!price.ok) return { ok: false, error: price.error };

  // The driver tip. Only delivery has a driver, and the amount is checked
  // here rather than trusted: this figure goes on a card.
  const tipPence = validateTip(input.tipPence, input.fulfilment, price.subtotalPence);
  if (tipPence === null) return { ok: false, error: `A tip has to be between £0 and ${(MAX_TIP_PENCE / 100).toFixed(0)}.` };
  // What the customer owes in total. The tip rides on top of the priced
  // basket; it is never discounted by a promo and never free-delivery'd away.
  const payablePence = price.totalPence + tipPence;

  // Gift card redemption (partial balance). Applied after promo + delivery.
  let giftCardId: string | null = null;
  let giftRedeem = 0;
  if (input.giftCardCode?.trim()) {
    const plan = await planRedemption(input.giftCardCode, payablePence);
    if ("error" in plan) return { ok: false, error: plan.error };
    giftCardId = plan.giftCardId;
    giftRedeem = plan.redeemPence;
  }
  let chargePence = payablePence - giftRedeem;
  // Stripe's GBP minimum is 30p; if a tiny remainder is left, keep a little on the card.
  if (chargePence > 0 && chargePence < 30) {
    giftRedeem = Math.max(0, giftRedeem - (30 - chargePence));
    chargePence = payablePence - giftRedeem;
  }

  // Create the pending order. How the customer chose to pay goes in the same
  // write: the payments row is only written AFTER an order is marked paid, and
  // a till polling in that gap once read "no payment yet" as card and printed
  // PAID ONLINE on a cash delivery. Recorded here, it is known from the first
  // instant the order exists.
  const newOrder = {
      location_id: locationId,
      customer_id: customerId,
      idempotency_key: idem,
      fulfilment: input.fulfilment,
      status: "pending_payment",
      subtotal_pence: price.subtotalPence,
      discount_pence: price.discountPence,
      delivery_fee_pence: price.deliveryFeePence,
      tip_pence: tipPence,
      // The total includes the tip, because it is what the customer pays and
      // what a refund has to reckon with.
      total_pence: payablePence,
      promo_code: price.promoApplied,
      gift_card_id: giftCardId,
      gift_card_pence: giftRedeem,
      prep_time_min: price.etaMin,
      // Null means "as soon as you can". A time here is one the kitchen
      // offered and the server re-checked above.
      scheduled_for: input.scheduledFor ? new Date(input.scheduledFor).toISOString() : null,
      delivery_address: input.fulfilment === "delivery" ? input.deliveryAddress : null,
      contact_name: name,
      contact_email: email,
      contact_phone: input.contact.phone.trim(),
      notes: input.notes?.trim() || null,
      marketing_opt_in: Boolean(input.marketingOptIn),
      // Required by the database (migration 0035): an order cannot exist
      // without knowing how it is paid, so the kitchen ticket never guesses.
      payment_method: cash ? "cash" : "card",
  };

  const { data: order, error } = await supabase
    .from("orders")
    .insert(newOrder)
    .select("id, code, track_token")
    .single();

  if (error || !order) {
    // Concurrent submit with the same key lost the unique-index race — resume the
    // order the winner created instead of erroring.
    if (idem) {
      const { data: raced } = await supabase
        .from("orders")
        .select("id, code, track_token, status, total_pence, gift_card_pence, created_at")
        .eq("idempotency_key", idem)
        // Only a recent key resumes an order; an older one starts a new one.
        .gte("created_at", new Date(Date.now() - IDEMPOTENCY_WINDOW_MS).toISOString())
        .maybeSingle();
      if (raced) {
        const r2 = await resumeExistingOrder(raced, cash);
        if (r2) return r2;
      }
    }
    return { ok: false, error: "We couldn't start your order — please try again." };
  }

  const orderId = order.id as string;

  await recordOrderEvent(orderId, "ORDER_CREATED", { code: order.code, totalPence: payablePence, tipPence, fulfilment: input.fulfilment });

  await supabase.from("order_items").insert(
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

  // F5: reserve the promo atomically before any payment is taken. A row lock in
  // reserve_promo serialises concurrent checkouts, so a single-use code can't be
  // spent twice. On rejection, roll back the order we just created.
  if (price.promoId) {
    const { error: reserveErr } = await supabase.rpc("reserve_promo", {
      p_promo_id: price.promoId,
      p_order_id: orderId,
      p_customer_id: customerId,
    });
    if (reserveErr) {
      await supabase.from("order_items").delete().eq("order_id", orderId);
      await supabase.from("orders").delete().eq("id", orderId);
      return { ok: false, error: "That promo code can no longer be applied." };
    }
  }

  // Fully covered by the gift card → no card payment. F7: debit the card FIRST
  // and mark the order paid only if the full amount was taken. A concurrent
  // drain of the same card makes the debit return ok:false, so we cancel this
  // order instead of completing it — no free order on a race.
  if (chargePence <= 0) {
    const debit = giftCardId
      ? await debitGiftCard(giftCardId, giftRedeem, orderId)
      : { ok: true, debitedPence: 0 };
    if (!debit.ok) {
      if (price.promoId) await supabase.rpc("release_promo", { p_order_id: orderId });
      await supabase.from("orders").update({ status: "cancelled" }).eq("id", orderId);
      return { ok: false, error: "That gift card no longer covers your order — please try again." };
    }
    // confirmPaidOrder re-runs debitGiftCard, but it is idempotent per order, so
    // the balance is not taken twice.
    await confirmPaidOrder(orderId, { method: "gift_card", amountPence: debit.debitedPence, paymentIntent: null });
    return { ok: true, url: `${await checkoutBaseUrl()}/order/track/${order.track_token as string}?paid=1` };
  }

  // Cash: nothing to charge now. Confirm it so the kitchen sees it, recorded as
  // method 'cash' so the sales report and the terminal both know the money has
  // not been taken yet — whoever hands the food over has to collect it.
  if (cash) {
    await confirmPaidOrder(orderId, { method: "cash", amountPence: chargePence, paymentIntent: null });
    // Flush the outbox now. Card orders get this from the Stripe webhook;
    // cash never touches Stripe, so without it the kitchen's Telegram and
    // push alerts would wait for the nightly cron. after() keeps it off the
    // customer's response.
    after(async () => { await Promise.allSettled([dispatchDue(), dispatchTelegramDue()]); });
    return { ok: true, url: `${await checkoutBaseUrl()}/order/track/${order.track_token as string}?cash=1` };
  }

  return resumeCheckout(orderId, order.code as string, order.track_token as string, chargePence, email);
}

type ExistingOrder = { id: string; code: string; track_token: string; status: string; total_pence: number; gift_card_pence: number; created_at: string };

/**
 * Return the right CheckoutResult for an order that already exists for this
 * idempotency key (network retry / double-submit). Never creates a new order.
 */
async function resumeExistingOrder(o: ExistingOrder, cash: boolean): Promise<CheckoutResult | null> {
  const track = `${await checkoutBaseUrl()}/order/track/${o.track_token}?paid=1`;

  // One rule, tested in src/lib/ordering/idempotency.test.ts.
  const decision = resumeDecision(o.status, Date.now() - new Date(o.created_at).getTime());
  if (decision === "new") return null;
  if (decision === "cancelled") {
    return { ok: false, error: "That order was cancelled. Please start a new order." };
  }

  if (o.status !== "pending_payment") {
    // Already paid and recent — a retry. Send them to tracking, don't re-charge.
    return { ok: true, url: track };
  }
  // Still awaiting payment: re-open a Stripe session for the outstanding amount.
  const charge = o.total_pence - (o.gift_card_pence ?? 0);
  if (charge <= 0) return { ok: true, url: track };
  // The customer may have started on card and come back to choose cash. This
  // path used to re-open a Stripe session regardless, which sent them to the
  // card form they had just rejected.
  if (cash) {
    await confirmPaidOrder(o.id, { method: "cash", amountPence: charge, paymentIntent: null });
    // Flush the outbox now. Card orders get this from the Stripe webhook;
    // cash never touches Stripe, so without it the kitchen's Telegram and
    // push alerts would wait for the nightly cron. after() keeps it off the
    // customer's response.
    after(async () => { await Promise.allSettled([dispatchDue(), dispatchTelegramDue()]); });
    return { ok: true, url: `${await checkoutBaseUrl()}/order/track/${o.track_token}?cash=1` };
  }
  return resumeCheckout(o.id, o.code, o.track_token, charge, undefined);
}

/**
 * Idempotency key for creating a Checkout Session.
 *
 * It has to do two opposing jobs: stop a double-submit charging twice, and
 * still allow a genuinely different attempt. Stripe refuses a reused key when
 * ANY parameter differs, so a key of just the order id broke the ordinary
 * flow of starting payment, going back, changing something and trying again —
 * the customer saw "we couldn't reach the payment provider".
 *
 * Fingerprinting the parameters that decide the charge gives both: identical
 * retries replay the same session, a changed amount or email creates a new one.
 */
function sessionIdempotencyKey(
  orderId: string,
  embedded: boolean,
  chargePence: number,
  email: string | undefined,
  returnUrl: string,
): string {
  const fingerprint = createHash("sha256")
    .update([orderId, embedded ? "emb" : "hos", chargePence, email ?? "", returnUrl].join("|"))
    .digest("hex")
    .slice(0, 24);
  return `session_${orderId}_${fingerprint}`;
}

/** Create (or idempotently re-create) the Stripe session for an order. */
async function resumeCheckout(
  orderId: string,
  code: string,
  trackToken: string,
  chargePence: number,
  email: string | undefined,
): Promise<CheckoutResult> {
  // Embedded Checkout (card entry stays in our /order/checkout page) is used only
  // when the publishable key is configured; otherwise we fall back to hosted
  // Checkout (redirect to Stripe) so checkout keeps working with no client key.
  const embedded = Boolean(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY);
  const track = `${await checkoutBaseUrl()}/order/track/${trackToken}?paid=1`;
  try {
    const cancel = `${await checkoutBaseUrl()}/order/checkout?canceled=1`;
    const create = (key: string) => createCheckoutSession({
      amountPence: chargePence,
      orderCode: code,
      description: `Order ${code}`,
      ...(embedded
        ? { uiMode: "embedded" as const, returnUrl: track }
        : { successUrl: track, cancelUrl: cancel }),
      customerEmail: email,
      metadata: { order_id: orderId, code },
      // Stripe idempotency: a retried session-create for this order can't double-charge.
      // Keyed by mode too, so enabling embedded later doesn't replay a hosted session.
      idempotencyKey: key,
    });

    const key = sessionIdempotencyKey(orderId, embedded, chargePence, email, track);
    let session;
    try {
      session = await create(key);
    } catch (err) {
      // Belt and braces: if Stripe still reports a key clash for a parameter we
      // did not fingerprint, make a fresh session rather than telling a customer
      // with their card out that payment is unavailable.
      const message = err instanceof Error ? err.message : String(err);
      if (!/idempotent/i.test(message)) throw err;
      console.warn(`[checkout] idempotency clash for ${code}, retrying with a fresh key: ${message}`);
      session = await create(`${key}_${Date.now()}`);
    }
    // Remember the session so a delayed or failed webhook can be recovered by
    // asking Stripe directly (see src/lib/ordering/reconcile.ts).
    await recordOrderEvent(orderId, "CHECKOUT_SESSION_CREATED", { sessionId: session.id, embedded });
    if (embedded) {
      if (!session.clientSecret) return { ok: false, error: "We couldn't start the payment — please try again." };
      return { ok: true, clientSecret: session.clientSecret };
    }
    if (!session.url) return { ok: false, error: "We couldn't start the payment — please try again." };
    return { ok: true, url: session.url };
  } catch (err) {
    // Stripe's own error text (e.g. invalid key, bad param) — never contains the
    // secret key or card data — so a payment-provider failure is diagnosable.
    console.error(`[checkout] Stripe session create failed for ${code}: ${err instanceof Error ? err.message : String(err)}`);
    // Put it where the office will see it. A console line on a serverless
    // host is invisible to them; Admin -> Activity -> Site issues is not.
    await recordOrderEvent(orderId, "CHECKOUT_FAILED", {
      message: err instanceof Error ? err.message : String(err),
      amountPence: chargePence,
    });
    // Free any reserved promo so an unpaid, abandoned order doesn't consume a
    // single-use code (release_promo is a no-op when nothing was reserved).
    const supabase = getServiceClient();
    if (supabase) await supabase.rpc("release_promo", { p_order_id: orderId });
    return { ok: false, error: "We couldn't reach the payment provider — please try again." };
  }
}
