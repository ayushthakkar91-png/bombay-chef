import "server-only";

import { getDailySummary, type DailySummary } from "./daily-summary";

export type WeekTotals = {
  /** Monday of the week, `yyyy-mm-dd` (London). */
  startISO: string;
  /** Sunday of the week, `yyyy-mm-dd` (London). */
  endISO: string;
  orders: number;
  totalPence: number;
  cashOrders: number;
  cashPence: number;
  byBranch: { name: string; orders: number; totalPence: number }[];
};

export type WeeklySummary = {
  thisWeek: WeekTotals;
  lastWeek: WeekTotals;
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
export function mondayOnOrBefore(dateISO: string): string {
  const dow = new Date(`${dateISO}T12:00:00Z`).getUTCDay(); // 0 Sun … 6 Sat
  const back = dow === 0 ? 6 : dow - 1;
  return addDays(dateISO, -back);
}

async function totalsFor(mondayISO: string): Promise<WeekTotals | null> {
  const days = Array.from({ length: 7 }, (_, i) => addDays(mondayISO, i));
  const read = await Promise.all(days.map((d) => getDailySummary(d)));
  const summaries = read.filter((s): s is DailySummary => s !== null);
  // A null day is a database that could not be reached. Totalling the rest
  // would report its trade as never having happened.
  if (summaries.length < days.length) return null;

  const week: WeekTotals = {
    startISO: mondayISO,
    endISO: addDays(mondayISO, 6),
    orders: 0,
    totalPence: 0,
    cashOrders: 0,
    cashPence: 0,
    byBranch: [],
  };

  const branches = new Map<string, { name: string; orders: number; totalPence: number }>();
  for (const s of summaries) {
    week.orders += s.orders;
    week.totalPence += s.totalPence;
    week.cashOrders += s.cashOrders;
    week.cashPence += s.cashPence;
    for (const b of s.branches) {
      const row = branches.get(b.name) ?? { name: b.name, orders: 0, totalPence: 0 };
      row.orders += b.orders;
      row.totalPence += b.totalPence;
      branches.set(b.name, row);
    }
  }
  week.byBranch = [...branches.values()].sort((a, b) => b.totalPence - a.totalPence);
  return week;
}

/**
 * The week that just ended, against the one before it.
 *
 * `todayISO` is normally the Monday the report is sent on, so "this week" means
 * the seven days that finished yesterday — a complete week, not a partial one.
 * Comparing a part-week against a whole one would show a fall every Monday
 * morning and mean nothing.
 */
export async function getWeeklySummary(todayISO: string): Promise<WeeklySummary | null> {
  const thisMonday = mondayOnOrBefore(todayISO);
  const lastMonday = addDays(thisMonday, -7);
  const weekBefore = addDays(thisMonday, -14);

  const [lastWeek, priorWeek] = await Promise.all([totalsFor(lastMonday), totalsFor(weekBefore)]);
  return lastWeek && priorWeek ? { thisWeek: lastWeek, lastWeek: priorWeek } : null;
}
