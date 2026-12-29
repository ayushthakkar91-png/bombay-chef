import "server-only";

import { getServiceClient } from "@/lib/supabase/clients";
import { dateTimeToInstant } from "@/lib/reservations/time";
import type { OrderStatus } from "@/lib/ordering/constants";

/**
 * Driver tips, by the week they were taken.
 *
 * Weekly because that is how they are paid out: one pot at the end of the
 * week, split by whoever drove. The system does not record who delivered an
 * order — there is no driver on an order — so this totals the money and
 * leaves the split to whoever knows who was on.
 *
 * Counted the same way the sales report counts: a tip belongs to the week its
 * order was PLACED and paid for, and a cancelled or refunded order's tip is
 * not money anybody is owed.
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

export type TipWeek = {
  /** Monday of the week, `yyyy-mm-dd` (London). */
  startISO: string;
  /** Sunday of the week. */
  endISO: string;
  /** True for the week still being traded — its total is not final. */
  inProgress: boolean;
  tipPence: number;
  /** Orders that carried a tip, not orders in the week. */
  tippedOrders: number;
  /** Delivery orders in the week, tipped or not — the denominator. */
  deliveryOrders: number;
  byBranch: { name: string; tipPence: number; tippedOrders: number }[];
};

export type TipsReport = {
  weeks: TipWeek[];
  /** Everything in the range, for the figures above the table. */
  tipPence: number;
  tippedOrders: number;
  deliveryOrders: number;
};

/** Add days to a `yyyy-mm-dd`, staying on calendar dates rather than instants. */
function addDays(dateISO: string, days: number): string {
  const [y, m, d] = dateISO.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/**
 * The Monday on or before a date.
 *
 * Built from a midday UTC instant so the weekday is never dragged across a
 * boundary by the clock change.
 */
function mondayOnOrBefore(dateISO: string): string {
  const dow = new Date(`${dateISO}T12:00:00Z`).getUTCDay(); // 0 Sun … 6 Sat
  return addDays(dateISO, dow === 0 ? -6 : -(dow - 1));
}

/** Today's London calendar date. */
function londonToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
}

/**
 * The last `weeks` Monday-to-Sunday weeks, newest first.
 *
 * One query for the whole span rather than one per week: a payout screen that
 * made twelve round trips to show twelve rows would be slower than the report
 * it replaces.
 */
export async function getTipsReport(weeks = 8): Promise<TipsReport | null> {
  const supabase = getServiceClient();
  if (!supabase) return null;

  const thisMonday = mondayOnOrBefore(londonToday());
  const firstMonday = addDays(thisMonday, -7 * (weeks - 1));
  const start = dateTimeToInstant(firstMonday, 0, 0);
  const end = dateTimeToInstant(addDays(thisMonday, 7), 0, 0);

  const [{ data: orders }, { data: locs }] = await Promise.all([
    supabase
      .from("orders")
      .select("location_id, tip_pence, status, fulfilment, placed_at")
      .not("placed_at", "is", null)
      .gte("placed_at", start.toISOString())
      .lt("placed_at", end.toISOString())
      .eq("fulfilment", "delivery")
      .limit(20000),
    supabase.from("locations").select("id, name"),
  ]);

  const nameOf = new Map<string, string>();
  for (const l of locs ?? []) nameOf.set(l.id as string, (l.name as string) ?? "Branch");

  // Every week in the span, so a week with no tips is a row of zeroes rather
  // than a gap. A missing week reads as "not loaded yet", and somebody would
  // go looking for money that was simply never tipped.
  const byWeek = new Map<string, TipWeek>();
  for (let i = 0; i < weeks; i++) {
    const startISO = addDays(firstMonday, 7 * i);
    byWeek.set(startISO, {
      startISO,
      endISO: addDays(startISO, 6),
      inProgress: startISO === thisMonday,
      tipPence: 0,
      tippedOrders: 0,
      deliveryOrders: 0,
      byBranch: [],
    });
  }

  const branchOf = new Map<string, Map<string, { name: string; tipPence: number; tippedOrders: number }>>();
  const report: TipsReport = { weeks: [], tipPence: 0, tippedOrders: 0, deliveryOrders: 0 };

  for (const o of orders ?? []) {
    if (!REV.has(o.status as string)) continue;

    // Which week it falls in, by its London date.
    const placedISO = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(
      new Date(o.placed_at as string),
    );
    const weekISO = mondayOnOrBefore(placedISO);
    const week = byWeek.get(weekISO);
    if (!week) continue;

    week.deliveryOrders++;
    report.deliveryOrders++;

    const tip = (o.tip_pence as number) ?? 0;
    if (tip <= 0) continue;

    week.tipPence += tip;
    week.tippedOrders++;
    report.tipPence += tip;
    report.tippedOrders++;

    const branches = branchOf.get(weekISO) ?? new Map();
    const id = o.location_id as string;
    const row = branches.get(id) ?? { name: nameOf.get(id) ?? "Branch", tipPence: 0, tippedOrders: 0 };
    row.tipPence += tip;
    row.tippedOrders++;
    branches.set(id, row);
    branchOf.set(weekISO, branches);
  }

  for (const [weekISO, week] of byWeek) {
    week.byBranch = [...(branchOf.get(weekISO)?.values() ?? [])].sort((a, b) => b.tipPence - a.tipPence);
  }

  // Newest first: the week you are about to pay out is the one you came for.
  report.weeks = [...byWeek.values()].sort((a, b) => b.startISO.localeCompare(a.startISO));
  return report;
}
