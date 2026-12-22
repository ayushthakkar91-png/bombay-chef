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
};

export type DailySummary = {
  /** The London day being reported, `yyyy-mm-dd`. */
  dateISO: string;
  branches: BranchDay[];
  orders: number;
  totalPence: number;
  cashOrders: number;
  cashPence: number;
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

  const [{ data: orders }, { data: locs }] = await Promise.all([
    supabase
      .from("orders")
      .select("location_id, total_pence, payment_method, status")
      .not("placed_at", "is", null)
      .gte("placed_at", start.toISOString())
      .lt("placed_at", end.toISOString())
      .limit(5000),
    supabase.from("locations").select("id, name"),
  ]);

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
      };
      rows.set(id, r);
    }
    return r;
  };

  const summary: DailySummary = { dateISO, branches: [], orders: 0, totalPence: 0, cashOrders: 0, cashPence: 0 };

  for (const o of orders ?? []) {
    if (!REV.has(o.status as string)) continue;
    const total = (o.total_pence as number) ?? 0;
    const b = branch(o.location_id as string);

    b.orders++;
    b.totalPence += total;
    summary.orders++;
    summary.totalPence += total;

    // payment_method is never null — the database refuses it — but a row written
    // before migration 0035 could still be anything, so card is the fallback
    // rather than silently adding an unknown order to the cash figure.
    if (o.payment_method === "cash") {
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
