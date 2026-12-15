import "server-only";

import { getServiceClient } from "@/lib/supabase/clients";
import { type Tier, tierForLifetime } from "@/lib/loyalty/constants";

export type LoyaltyMember = {
  customerId: string;
  name: string | null;
  email: string | null;
  pointsBalance: number;
  pointsLifetime: number;
  tier: Tier;
  ordersCount: number;
  lifetimeValuePence: number;
  lastOrderAt: string | null;
  optedIn: boolean;
};

export type LoyaltyMembers = {
  members: LoyaltyMember[];
  total: number;
  /** Totals across every member, not just the page on screen. */
  totalPoints: number;
  totalLifetime: number;
};

const num = (v: unknown): number => Number(v ?? 0);

/** Statuses that represent money actually taken, matching the reports. */
const REVENUE_STATUSES = [
  "paid",
  "accepted",
  "preparing",
  "ready_for_collection",
  "out_for_delivery",
  "completed",
] as const;

/**
 * Every customer with an account, and the points they hold.
 *
 * It starts from customers rather than from loyalty_accounts on purpose. A
 * loyalty_accounts row only appears once somebody earns a point, and at the
 * time of writing two exist against 326 accounts, so listing those would
 * answer "who has points" when the question asked was "who has an account".
 * A customer with none is shown holding zero, which is the true answer.
 *
 * Orders and spend are counted from the orders table rather than read from
 * customers.orders_count and customers.lifetime_value_pence. Those columns
 * are documented as maintained on order completion and are currently zero
 * for every customer, including ones with orders, so trusting them would
 * print a wrong number next to a right one.
 *
 * Read with the service client because this crosses customers, profiles,
 * auth users, orders and loyalty accounts for a staff member, which no
 * single customer RLS policy is meant to allow. The caller does the role
 * check.
 */
export async function listLoyaltyMembers(opts: {
  q?: string;
  sort?: "points" | "lifetime" | "recent" | "name";
  page: number;
  pageSize: number;
}): Promise<LoyaltyMembers> {
  const empty: LoyaltyMembers = { members: [], total: 0, totalPoints: 0, totalLifetime: 0 };
  const supabase = getServiceClient();
  if (!supabase) return empty;

  const { data: customers } = await supabase
    .from("customers")
    .select("id, loyalty_opt_in")
    .limit(20000);
  if (!customers?.length) return empty;

  const [{ data: accounts }, { data: profiles }, { data: orders }, { data: users }] = await Promise.all([
    supabase.from("loyalty_accounts").select("customer_id, points_balance, points_lifetime, tier").limit(20000),
    supabase.from("profiles").select("id, full_name").limit(20000),
    supabase
      .from("orders")
      .select("customer_id, total_pence, status, placed_at")
      .not("customer_id", "is", null)
      .in("status", [...REVENUE_STATUSES])
      .limit(20000),
    // Emails live on the auth user, not on the profile.
    supabase.auth.admin.listUsers({ perPage: 1000 }).then((r) => ({ data: r.data?.users ?? [] })),
  ]);

  const accountById = new Map((accounts ?? []).map((a) => [a.customer_id as string, a]));
  const nameById = new Map((profiles ?? []).map((p) => [p.id as string, (p.full_name as string | null) ?? null]));
  const emailById = new Map((users ?? []).map((u) => [u.id, u.email ?? null]));

  const tally = new Map<string, { orders: number; pence: number; last: string | null }>();
  for (const o of orders ?? []) {
    const id = o.customer_id as string;
    const t = tally.get(id) ?? { orders: 0, pence: 0, last: null };
    t.orders++;
    t.pence += num(o.total_pence);
    const at = o.placed_at as string | null;
    if (at && (!t.last || at > t.last)) t.last = at;
    tally.set(id, t);
  }

  let members: LoyaltyMember[] = customers.map((c) => {
    const id = c.id as string;
    const a = accountById.get(id);
    const lifetime = num(a?.points_lifetime);
    const t = tally.get(id);
    return {
      customerId: id,
      name: nameById.get(id) ?? null,
      email: emailById.get(id) ?? null,
      pointsBalance: num(a?.points_balance),
      pointsLifetime: lifetime,
      // The stored tier can lag behind the ledger, so it is derived rather
      // than trusted; the figure beside it has to agree with it.
      tier: (a?.tier as Tier | undefined) ?? tierForLifetime(lifetime),
      ordersCount: t?.orders ?? 0,
      lifetimeValuePence: t?.pence ?? 0,
      lastOrderAt: t?.last ?? null,
      optedIn: Boolean(c.loyalty_opt_in),
    };
  });

  const totalPoints = members.reduce((s, m) => s + m.pointsBalance, 0);
  const totalLifetime = members.reduce((s, m) => s + m.pointsLifetime, 0);

  const q = opts.q?.trim().toLowerCase();
  if (q) {
    members = members.filter(
      (m) => m.name?.toLowerCase().includes(q) || m.email?.toLowerCase().includes(q),
    );
  }

  const sort = opts.sort ?? "points";
  members.sort((a, b) => {
    if (sort === "name") return (a.name ?? a.email ?? "").localeCompare(b.name ?? b.email ?? "");
    if (sort === "lifetime") return b.pointsLifetime - a.pointsLifetime;
    if (sort === "recent") return (b.lastOrderAt ?? "").localeCompare(a.lastOrderAt ?? "");
    return b.pointsBalance - a.pointsBalance;
  });

  const total = members.length;
  const from = (Math.max(1, opts.page) - 1) * opts.pageSize;
  return { members: members.slice(from, from + opts.pageSize), total, totalPoints, totalLifetime };
}
