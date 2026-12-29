import "server-only";

import { getServiceClient } from "@/lib/supabase/clients";
import { dateTimeToInstant } from "@/lib/reservations/time";
import type { OrderStatus } from "@/lib/ordering/constants";

/**
 * Driver tips, by the week they were taken.
 *
 * Weekly because that is how they are paid out: one pot at the end of the
 * week, split equally between whoever drove. So the only figure that decides
 * anything is the total — there is deliberately no per-branch or per-driver
 * split here, because neither changes what anybody is handed.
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
};

export type TipsReport = {
  /** Newest first: the week being paid out is the one you came for. */
  weeks: TipWeek[];
  /** Everything in the span, for the figure above the table. */
  tipPence: number;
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

/** A London calendar date, from an instant or from now. */
const londonDate = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(d);

/**
 * The last `weeks` Monday-to-Sunday weeks, newest first.
 *
 * One query for the whole span rather than one per week: a payout screen that
 * made eight round trips to show eight rows would be slower than the counting
 * it replaces.
 */
export async function getTipsReport(weeks = 8): Promise<TipsReport | null> {
  const supabase = getServiceClient();
  if (!supabase) return null;

  const thisMonday = mondayOnOrBefore(londonDate(new Date()));
  const firstMonday = addDays(thisMonday, -7 * (weeks - 1));
  const start = dateTimeToInstant(firstMonday, 0, 0);
  const end = dateTimeToInstant(addDays(thisMonday, 7), 0, 0);

  const { data: orders } = await supabase
    .from("orders")
    .select("tip_pence, status, placed_at")
    .not("placed_at", "is", null)
    .gt("tip_pence", 0)
    .gte("placed_at", start.toISOString())
    .lt("placed_at", end.toISOString())
    .limit(20000);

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
    });
  }

  let tipPence = 0;
  for (const o of orders ?? []) {
    if (!REV.has(o.status as string)) continue;
    const tip = (o.tip_pence as number) ?? 0;
    if (tip <= 0) continue;

    // Which week it falls in, by its LONDON date. Reading the UTC date would
    // move a late Sunday order in summer into the previous week's payout.
    const week = byWeek.get(mondayOnOrBefore(londonDate(new Date(o.placed_at as string))));
    if (!week) continue;

    week.tipPence += tip;
    tipPence += tip;
  }

  return {
    weeks: [...byWeek.values()].sort((a, b) => b.startISO.localeCompare(a.startISO)),
    tipPence,
  };
}
