import "server-only";

import { getUserClient, getServiceClient } from "@/lib/supabase/clients";
import { LIVE_STATUSES, type OrderStatus, type Fulfilment } from "@/lib/ordering/constants";
import { dateTimeToInstant } from "@/lib/reservations/time";

export type OrderLine = {
  name: string;
  unitPence: number;
  qty: number;
  modifiers: { name: string; pricePence: number }[];
  lineTotalPence: number;
  notes: string | null;
};

export type Order = {
  id: string;
  code: string;
  locationId: string;
  fulfilment: Fulfilment;
  status: OrderStatus;
  /** How the customer chose to pay. Never null: the database refuses it. */
  paymentMethod: "cash" | "card";
  subtotalPence: number;
  discountPence: number;
  deliveryFeePence: number;
  /** Optional tip for the delivery driver, already inside totalPence. */
  tipPence: number;
  giftCardPence: number;
  totalPence: number;
  promoCode: string | null;
  deliveryAddress: Record<string, unknown> | null;
  prepTimeMin: number | null;
  scheduledFor: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  notes: string | null;
  trackToken: string | null;
  placedAt: string | null;
  createdAt: string;
  /** Only the history and detail reads ask for this; absent on the others. */
  source?: string;
};

export type OrderDetail = Order & {
  items: OrderLine[];
  /** Money off paid for with points, and how many points that took. */
  loyaltyRedeemPence: number;
  loyaltyPointsRedeemed: number;
  payment: {
    status: string;
    /** 'card', 'cash', 'gift_card'… — whether the money has actually arrived. */
    method: string | null;
    cardBrand: string | null;
    cardLast4: string | null;
    paymentIntent: string | null;
  } | null;
  /**
   * Cash on collection or delivery: the order is confirmed, the money is not in.
   *
   * Status "paid" means "the order is placed and the kitchen should cook it",
   * which for a cash order reads to staff as "already paid for" — and somebody
   * hands over food without taking the money.
   */
  isCash: boolean;
};

const SELECT =
  "id, code, payment_method, location_id, fulfilment, status, subtotal_pence, discount_pence, delivery_fee_pence, tip_pence, gift_card_pence, total_pence, promo_code, delivery_address, prep_time_min, scheduled_for, contact_name, contact_email, contact_phone, notes, track_token, placed_at, created_at";

function map(r: Record<string, unknown>): Order {
  return {
    id: r.id as string,
    code: r.code as string,
    locationId: r.location_id as string,
    fulfilment: r.fulfilment as Fulfilment,
    status: r.status as OrderStatus,
    paymentMethod: r.payment_method === "cash" ? "cash" : "card",
    subtotalPence: (r.subtotal_pence as number) ?? 0,
    discountPence: (r.discount_pence as number) ?? 0,
    deliveryFeePence: (r.delivery_fee_pence as number) ?? 0,
    tipPence: (r.tip_pence as number) ?? 0,
    giftCardPence: (r.gift_card_pence as number) ?? 0,
    totalPence: (r.total_pence as number) ?? 0,
    promoCode: (r.promo_code as string | null) ?? null,
    deliveryAddress: (r.delivery_address as Record<string, unknown> | null) ?? null,
    prepTimeMin: (r.prep_time_min as number | null) ?? null,
    scheduledFor: (r.scheduled_for as string | null) ?? null,
    contactName: (r.contact_name as string | null) ?? null,
    contactEmail: (r.contact_email as string | null) ?? null,
    contactPhone: (r.contact_phone as string | null) ?? null,
    notes: (r.notes as string | null) ?? null,
    trackToken: (r.track_token as string | null) ?? null,
    placedAt: (r.placed_at as string | null) ?? null,
    createdAt: r.created_at as string,
    source: r.source as string | undefined,
  };
}

function mapItems(rows: Record<string, unknown>[] | null): OrderLine[] {
  return (rows ?? []).map((it) => ({
    name: it.name as string,
    unitPence: (it.unit_price_pence as number) ?? 0,
    qty: (it.qty as number) ?? 1,
    modifiers: ((it.modifiers as { name: string; price_delta_pence?: number; pricePence?: number }[] | null) ?? []).map((m) => ({
      name: m.name,
      pricePence: m.pricePence ?? m.price_delta_pence ?? 0,
    })),
    lineTotalPence: (it.line_total_pence as number) ?? 0,
    notes: (it.notes as string | null) ?? null,
  }));
}

/* ---- Admin reads (RLS: staff at location) ----------------------------- */

/**
 * How far back "live" reaches. An order placed 18 hours ago is not in the
 * kitchen whatever its status says — nobody at Battersea pressed Accept or
 * Complete on 52 orders, so every paid order since launch sat on the live
 * screen reading "14h late", and a real new order arrived below them. The
 * nightly sweep (api/cron/reconcile) completes anything older, so the status
 * catches up with reality; this window keeps the screen honest meanwhile.
 * A scheduled order is judged by its slot, not when it was placed.
 */
export const LIVE_WINDOW_MS = 18 * 60 * 60 * 1000;

export async function listLiveOrders(locationId: string): Promise<OrderDetail[]> {
  const supabase = await getUserClient();
  if (!supabase) return [];
  const since = new Date(Date.now() - LIVE_WINDOW_MS).toISOString();
  const { data } = await supabase
    .from("orders")
    .select(`${SELECT}, order_items(name, unit_price_pence, qty, modifiers, line_total_pence, notes), payments(status, method, card_brand, card_last4, provider_payment_intent)`)
    .eq("location_id", locationId)
    .in("status", LIVE_STATUSES)
    .or(`placed_at.gte.${since},scheduled_for.gte.${since}`)
    .limit(60)
    // Newest first. The screen was built oldest-first, as a cook-next queue,
    // which is right in a clean service — but the moment anything is left
    // unfinished those stale orders hold the top of the screen and a new order
    // arrives below the fold, where nobody is looking.
    .order("created_at", { ascending: false });
  return (data as Record<string, unknown>[] | null ?? []).map(toDetail);
}

export async function listOrders(
  locationId: string,
  opts: { statuses?: OrderStatus[]; limit?: number } = {},
): Promise<Order[]> {
  const supabase = await getUserClient();
  if (!supabase) return [];
  let q = supabase.from("orders").select(SELECT).eq("location_id", locationId);
  if (opts.statuses?.length) q = q.in("status", opts.statuses);
  const { data } = await q.order("created_at", { ascending: false }).limit(opts.limit ?? 100);
  return (data as Record<string, unknown>[] | null ?? []).map(map);
}

/**
 * One page of history, newest first, with the total so the page can say
 * "1–10 of 123". The history screen used to fetch 200 rows and show them all
 * — slow at every branch and getting slower every day.
 */
export type PaymentMethod = "cash" | "card";

/**
 * What the history screen is asking for.
 *
 * Every field is optional and an omitted field means "no restriction", so
 * an empty object is the unfiltered history. An empty ARRAY is different
 * and deliberate: it means the staff member unticked every box in that
 * group, which can only match nothing, and saying so is more honest than
 * quietly showing them everything.
 */
export type OrderFilters = {
  statuses?: OrderStatus[];
  payments?: PaymentMethod[];
  fulfilments?: Fulfilment[];
  /** London calendar days, inclusive at both ends: "2026-12-01". */
  from?: string;
  to?: string;
  /** Order code, customer name, email or phone. */
  q?: string;
};

/**
 * PostgREST reads `or=(a.ilike.x,b.ilike.y)` positionally, so a comma or a
 * bracket typed into the search box would be read as syntax rather than as
 * text. Stripping them keeps a stray character from turning into a broken
 * query, and the wildcards go too so a lone "%" does not match everything.
 */
function searchSafe(raw: string): string {
  return raw.replace(/[,()%_\\]/g, " ").trim().slice(0, 80);
}

type AnyQuery = {
  in: (col: string, vals: readonly string[]) => AnyQuery;
  gte: (col: string, v: string) => AnyQuery;
  lt: (col: string, v: string) => AnyQuery;
  neq: (col: string, v: string) => AnyQuery;
  or: (expr: string) => AnyQuery;
};

/**
 * A table order is stored as "cash" only to mean unpaid, and the totals do not
 * count it as cash. Listing it under Cash would give a list that adds up to more
 * than the Cash figure beside it. With Card ticked too nothing is being narrowed
 * by payment, so tables stay in.
 */
export function leavesOutDineIn(payments: PaymentMethod[] | undefined): boolean {
  return !!payments?.includes("cash") && !payments.includes("card");
}

/**
 * The filters, applied identically to the page query and the totals query.
 * `hasSource` is false on a database without the column, which has no table
 * orders to leave out.
 */
function applyOrderFilters<Q extends AnyQuery>(query: Q, f: OrderFilters, hasSource: boolean): Q {
  let q = query;
  if (f.statuses) q = q.in("status", f.statuses) as Q;
  if (f.payments) q = q.in("payment_method", f.payments) as Q;
  if (hasSource && leavesOutDineIn(f.payments)) q = q.neq("source", "dine_in") as Q;
  if (f.fulfilments) q = q.in("fulfilment", f.fulfilments) as Q;
  if (f.from) q = q.gte("created_at", dateTimeToInstant(f.from, 0, 0).toISOString()) as Q;
  if (f.to) {
    // Inclusive of the whole closing day: everything before the next midnight.
    const next = new Date(dateTimeToInstant(f.to, 0, 0));
    next.setDate(next.getDate() + 1);
    q = q.lt("created_at", next.toISOString()) as Q;
  }
  const term = f.q ? searchSafe(f.q) : "";
  if (term) {
    q = q.or(
      `code.ilike.*${term}*,contact_name.ilike.*${term}*,contact_email.ilike.*${term}*,contact_phone.ilike.*${term}*`,
    ) as Q;
  }
  return q;
}

/** True when a filter can match nothing at all, so no query is worth running. */
function filtersMatchNothing(f: OrderFilters): boolean {
  return f.statuses?.length === 0 || f.payments?.length === 0 || f.fulfilments?.length === 0;
}

/**
 * One page of history, newest first, with the total so the page can say
 * "1–10 of 123". The history screen used to fetch 200 rows and show them all
 * — slow at every branch and getting slower every day.
 */
export async function listOrdersPage(
  locationId: string,
  opts: OrderFilters & { page: number; pageSize: number },
): Promise<{ orders: Order[]; total: number }> {
  const supabase = await getUserClient();
  if (!supabase) return { orders: [], total: 0 };
  if (filtersMatchNothing(opts)) return { orders: [], total: 0 };
  const page = Math.max(1, Math.trunc(opts.page));
  const from = (page - 1) * opts.pageSize;
  const readPage = (hasSource: boolean) => {
    const columns: string = hasSource ? `${SELECT}, source` : SELECT;
    const base = supabase.from("orders").select(columns, { count: "exact" }).eq("location_id", locationId);
    const q = applyOrderFilters(base as unknown as AnyQuery, opts, hasSource) as unknown as typeof base;
    return q.order("created_at", { ascending: false }).range(from, from + opts.pageSize - 1);
  };
  let res = await readPage(true);
  if (res.error?.code === "42703") res = await readPage(false);
  const { data, count } = res;
  return { orders: (data as unknown as Record<string, unknown>[] | null ?? []).map(map), total: count ?? 0 };
}

/**
 * Money and counts across the WHOLE filtered set, not the page on screen.
 *
 * The page total answers "how many", but a manager narrowing to cash
 * deliveries last week is asking how much — and summing ten rows of a
 * hundred would answer a different question.
 */
export async function summariseOrders(
  locationId: string,
  filters: OrderFilters,
): Promise<{ totalPence: number; orders: number; avgPence: number; cashPence: number; cardPence: number; dineInPence: number } | null> {
  const empty = { totalPence: 0, orders: 0, avgPence: 0, cashPence: 0, cardPence: 0, dineInPence: 0 };
  const supabase = await getUserClient();
  if (!supabase) return empty;
  if (filtersMatchNothing(filters)) return empty;
  const readTotals = (hasSource: boolean) => {
    const columns: string = hasSource ? "total_pence, payment_method, source" : "total_pence, payment_method";
    const base = supabase.from("orders").select(columns).eq("location_id", locationId).limit(20000);
    return applyOrderFilters(base as unknown as AnyQuery, filters, hasSource) as unknown as typeof base;
  };
  let res = await readTotals(true);
  // 42703 is "no such column": with no `source` there are no dine-in rows to misfile.
  if (res.error?.code === "42703") res = await readTotals(false);
  if (res.error) {
    // Null, not zeros, so the panel can say so while the order list still works.
    console.error("[orders] could not total the history", res.error);
    return null;
  }
  const rows = (res.data as unknown as { total_pence: number | null; payment_method: string | null; source?: string | null }[] | null) ?? [];
  let totalPence = 0, cashPence = 0, cardPence = 0, dineInPence = 0;
  for (const r of rows) {
    const t = r.total_pence ?? 0;
    totalPence += t;
    // A table order says "cash" only to mean unpaid; how it settled is unknown.
    if (r.source === "dine_in") dineInPence += t;
    else if (r.payment_method === "cash") cashPence += t;
    else cardPence += t;
  }
  return {
    totalPence,
    orders: rows.length,
    avgPence: rows.length ? Math.round(totalPence / rows.length) : 0,
    cashPence,
    cardPence,
    dineInPence,
  };
}

export async function getOrderAdmin(id: string): Promise<OrderDetail | null> {
  const supabase = await getUserClient();
  if (!supabase) return null;
  const readOrder = (columns: string) =>
    supabase
      .from("orders")
      // The money columns the list view has no use for are read here, because
      // a receipt that does not add up is worse than no receipt.
      .select(
        `${columns}, loyalty_redeem_pence, loyalty_points_redeemed,` +
          ` order_items(name, unit_price_pence, qty, modifiers, line_total_pence, notes),` +
          ` payments(status, method, card_brand, card_last4, provider_payment_intent)`,
      )
      .eq("id", id)
      .maybeSingle();
  let res = await readOrder(`${SELECT}, source`);
  if (res.error?.code === "42703") res = await readOrder(SELECT);
  const { data } = res;
  if (!data) return null;
  return toDetail(data as unknown as Record<string, unknown>);
}

export type OrderEvent = { type: string; at: string; data: Record<string, unknown> };

/**
 * What happened to this order and when.
 *
 * Staff ask "when did it go out" far more often than they ask anything else
 * about a past order, and the answer was only in the logs.
 */
export async function listOrderEvents(orderId: string): Promise<OrderEvent[]> {
  const supabase = await getUserClient();
  if (!supabase) return [];
  const { data } = await supabase
    .from("order_events")
    .select("type, data, created_at")
    .eq("order_id", orderId)
    .order("created_at", { ascending: true })
    .limit(200);
  return (data ?? []).map((e) => ({
    type: e.type as string,
    at: e.created_at as string,
    data: (e.data as Record<string, unknown>) ?? {},
  }));
}

/* ---- Notification failures (dead-letter) for the dashboard alarm ------- */

export type NotificationFailure = { orderId: string; code: string; channel: string; lastError: string | null; attempts: number };

/**
 * Telegram/email notifications that hit the dead-letter (`failed`) for orders at
 * this location. Surfaced as a dashboard alarm so a paid order whose restaurant
 * notification couldn't be delivered is never silently missed. Uses the service
 * client (the outbox has no RLS policy) but scopes strictly by location.
 */
export async function listNotificationFailures(locationId: string): Promise<NotificationFailure[]> {
  const supabase = getServiceClient();
  if (!supabase) return [];
  const { data } = await supabase
    .from("notifications")
    .select("channel, last_error, attempts, order_id, orders!inner(code, location_id)")
    .eq("status", "failed")
    .in("channel", ["telegram", "email"])
    .eq("orders.location_id", locationId)
    .order("updated_at", { ascending: false })
    .limit(50);
  return (data as Record<string, unknown>[] | null ?? []).map((r) => {
    const o = r.orders as { code: string } | { code: string }[] | null;
    const order = Array.isArray(o) ? o[0] : o;
    return {
      orderId: r.order_id as string,
      code: order?.code ?? "—",
      channel: r.channel as string,
      lastError: (r.last_error as string | null) ?? null,
      attempts: (r.attempts as number) ?? 0,
    };
  });
}

/* ---- Activity / behaviour log (admin observability) ------------------- */

/**
 * Whether the customer's confirmation email went. "sent" means Brevo accepted
 * it — delivery to the inbox is not something we can see from here. "none"
 * is an order with no email address, which is allowed.
 */
export type EmailStatus = {
  state: "sent" | "failed" | "queued" | "none";
  to: string | null;
  at: string | null;
  error: string | null;
};

export type ActivityOrder = Order & { items: OrderLine[]; abandoned: boolean; email: EmailStatus };

/**
 * Recent orders at a location INCLUDING abandoned ones (never left
 * `pending_payment`). This is the "what did visitors put in their basket" feed:
 * a paid order is a sale; an abandoned one shows intent + where checkout dropped
 * off. Service client (we want every status), strictly scoped by location.
 */
export async function listRecentBaskets(locationId: string, limit = 40): Promise<ActivityOrder[]> {
  const supabase = getServiceClient();
  if (!supabase) return [];
  const { data } = await supabase
    .from("orders")
    .select(`${SELECT}, order_items(name, unit_price_pence, qty, modifiers, line_total_pence, notes)`)
    .eq("location_id", locationId)
    .order("created_at", { ascending: false })
    .limit(limit);
  const rows = (data as Record<string, unknown>[] | null) ?? [];

  // Did the confirmation email go? Two customers in one week said they had
  // nothing after ordering; without this column nobody could tell whether we
  // never sent it, Brevo refused it, or it is sitting in their spam folder.
  const ids = rows.map((r) => r.id as string);
  const { data: mails } = ids.length
    ? await supabase
        .from("notifications")
        .select("order_id, status, to_address, updated_at, last_error")
        .in("order_id", ids)
        .eq("channel", "email")
        .eq("template", "order_confirmation")
    : { data: [] as Record<string, unknown>[] };
  const emailByOrder = new Map<string, EmailStatus>();
  for (const m of (mails as Record<string, unknown>[] | null) ?? []) {
    const status = m.status as string;
    emailByOrder.set(m.order_id as string, {
      state: status === "sent" ? "sent" : status === "failed" ? "failed" : "queued",
      to: (m.to_address as string | null) ?? null,
      at: status === "sent" ? ((m.updated_at as string | null) ?? null) : null,
      error: (m.last_error as string | null) ?? null,
    });
  }

  return rows.map((r) => {
    const o = map(r);
    const email = emailByOrder.get(o.id) ?? { state: "none" as const, to: o.contactEmail ?? null, at: null, error: null };
    return { ...o, items: mapItems(r.order_items as Record<string, unknown>[] | null), abandoned: o.status === "pending_payment", email };
  });
}

export type ActivityEvent = { orderId: string; code: string; type: string; data: Record<string, unknown>; createdAt: string };

/**
 * Recent order-event audit trail at a location — the raw "log": ORDER_CREATED,
 * PAYMENT_CONFIRMED/FAILED/AMOUNT_MISMATCH, status changes, TELEGRAM_* sends.
 * Reading this top-to-bottom shows exactly what happened (and where it stalled,
 * e.g. many ORDER_CREATED with no PAYMENT_CONFIRMED = a broken webhook).
 */
export async function listRecentEvents(locationId: string, limit = 60): Promise<ActivityEvent[]> {
  const supabase = getServiceClient();
  if (!supabase) return [];
  const { data } = await supabase
    .from("order_events")
    .select("type, data, created_at, order_id, orders!inner(code, location_id)")
    .eq("orders.location_id", locationId)
    .order("created_at", { ascending: false })
    .limit(limit);
  return (data as Record<string, unknown>[] | null ?? []).map((r) => {
    const o = r.orders as { code: string } | { code: string }[] | null;
    const order = Array.isArray(o) ? o[0] : o;
    return {
      orderId: r.order_id as string,
      code: order?.code ?? "—",
      type: r.type as string,
      data: (r.data as Record<string, unknown> | null) ?? {},
      createdAt: r.created_at as string,
    };
  });
}

/* ---- Guest read by track token (service client) ----------------------- */

export async function getOrderByToken(token: string): Promise<OrderDetail | null> {
  const supabase = getServiceClient();
  if (!supabase || !token) return null;
  const { data } = await supabase
    .from("orders")
    .select(`${SELECT}, order_items(name, unit_price_pence, qty, modifiers, line_total_pence, notes), payments(status, method, card_brand, card_last4, provider_payment_intent), locations(name)`)
    .eq("track_token", token)
    .maybeSingle();
  if (!data) return null;
  return toDetail(data as Record<string, unknown>);
}

function toDetail(data: Record<string, unknown>): OrderDetail {
  const payments = (data.payments as Record<string, unknown>[] | null) ?? [];
  const p = payments[0];
  return {
    ...map(data),
    items: mapItems(data.order_items as Record<string, unknown>[] | null),
    // Only the detail query asks for these, so they are absent (not wrong)
    // on an order that came from a list query.
    loyaltyRedeemPence: (data.loyalty_redeem_pence as number) ?? 0,
    loyaltyPointsRedeemed: (data.loyalty_points_redeemed as number) ?? 0,
    payment: p
      ? {
          status: p.status as string,
          method: (p.method as string | null) ?? null,
          cardBrand: (p.card_brand as string | null) ?? null,
          cardLast4: (p.card_last4 as string | null) ?? null,
          paymentIntent: (p.provider_payment_intent as string | null) ?? null,
        }
      : null,
    // From the order itself, which the database requires to say cash or card.
    isCash: data.payment_method === "cash",
  };
}
