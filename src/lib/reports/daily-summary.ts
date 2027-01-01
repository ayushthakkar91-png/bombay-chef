import "server-only";

import { getServiceClient } from "@/lib/supabase/clients";
import { dateTimeToInstant } from "@/lib/reservations/time";
import type { OrderStatus } from "@/lib/ordering/constants";

/**
 * What a day's trading looked like, for the end-of-day Telegram message.
 *
 * Counted the same way the sales report counts: an order is money taken once it
 * is paid and has not been cancelled or refunded. Abandoned baskets never reach
 * these statuses, so they are excluded without having to say so.
 */
const REVENUE_STATUSES: OrderStatus[] = [
  "paid",
  "accepted",
  "preparing",
  "ready_for_collection",
  "out_for_delivery",
  "completed",
];
const REV = new Set<string>(REVENUE_STATUSES);

export type BranchDay = {
  locationId: string;
  name: string;
  orders: number;
  totalPence: number;
  cashOrders: number;
  cashPence: number;
  cardOrders: number;
  cardPence: number;
  dineInOrders: number;
  dineInPence: number;
};

export type DailySummary = {
  /** The London day being reported, `yyyy-mm-dd`. */
  dateISO: string;
  branches: BranchDay[];
  orders: number;
  totalPence: number;
  cashOrders: number;
  cashPence: number;
  dineInOrders: number;
  dineInPence: number;
};

/**
 * One London day's orders, broken down by branch.
 *
 * The window is built from the London calendar date rather than from UTC, so a
 * summary sent at 23:45 covers that day's trading whether the clocks are on GMT
 * or BST. `placed_at` is used rather than `created_at`: an order is counted on
 * the day the customer actually paid for it, which is what the kitchen and the
 * till agree on.
 */
export async function getDailySummary(dateISO: string): Promise<DailySummary | null> {
  const supabase = getServiceClient();
  if (!supabase) return null;

  const start = dateTimeToInstant(dateISO, 0, 0);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);

  const readOrders = (columns: string) =>
    supabase
      .from("orders")
      .select(columns)
      .not("placed_at", "is", null)
      .gte("placed_at", start.toISOString())
      .lt("placed_at", end.toISOString())
      .limit(5000);

  const columns = "location_id, total_pence, payment_method, status";
  const [first, { data: locs }] = await Promise.all([
    readOrders(`${columns}, source`),
    supabase.from("locations").select("id, name"),
  ]);
  // 42703 is "no such column". Without `source` no order can have been marked
  // dine-in, so the figures are still exact. Retrying after any other error
  // would count table bills as cash.
  const res = first.error?.code === "42703" ? await readOrders(columns) : first;
  // Thrown, not returned as empty: "No online orders today" would be believed,
  // and the weekly report skips a null day without saying so.
  if (res.error) throw new Error(`[daily-summary] could not read orders for ${dateISO}: ${res.error.message}`);
  // A column list held in a variable defeats supabase-js's row inference.
  const orders = res.data as unknown as Record<string, unknown>[] | null;

  const nameOf = new Map<string, string>();
  for (const l of locs ?? []) nameOf.set(l.id as string, (l.name as string) ?? "Branch");

  const rows = new Map<string, BranchDay>();
  const branch = (id: string): BranchDay => {
    let r = rows.get(id);
    if (!r) {
      r = {
        locationId: id,
        name: nameOf.get(id) ?? "Branch",
        orders: 0,
        totalPence: 0,
        cashOrders: 0,
        cashPence: 0,
        cardOrders: 0,
        cardPence: 0,
        dineInOrders: 0,
        dineInPence: 0,
      };
      rows.set(id, r);
    }
    return r;
  };

  const summary: DailySummary = {
    dateISO,
    branches: [],
    orders: 0,
    totalPence: 0,
    cashOrders: 0,
    cashPence: 0,
    dineInOrders: 0,
    dineInPence: 0,
  };

  for (const o of orders ?? []) {
    if (!REV.has(o.status as string)) continue;
    const total = (o.total_pence as number) ?? 0;
    const b = branch(o.location_id as string);

    b.orders++;
    b.totalPence += total;
    summary.orders++;
    summary.totalPence += total;

    // A table order is stored as "cash" to mean "not yet paid", but it settles
    // at the till by cash or card and nothing records which, so it can be
    // counted as neither.
    if (o.source === "dine_in") {
      b.dineInOrders++;
      b.dineInPence += total;
      summary.dineInOrders++;
      summary.dineInPence += total;
    } else if (o.payment_method === "cash") {
      // payment_method is never null — the database refuses it — but a row written
    // before migration 0035 could still be anything, so card is the fallback
    // rather than silently adding an unknown order to the cash figure.
      b.cashOrders++;
      b.cashPence += total;
      summary.cashOrders++;
      summary.cashPence += total;
    } else {
      b.cardOrders++;
      b.cardPence += total;
    }
  }

  summary.branches = [...rows.values()].sort((a, b) => b.totalPence - a.totalPence);
  return summary;
}
