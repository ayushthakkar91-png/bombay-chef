import type { DailySummary } from "./daily-summary";

const money = (pence: number) => `£${(pence / 100).toFixed(2)}`;

/** "Monday 22 December" — how a person would say the date out loud. */
export function formatSummaryDate(dateISO: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(`${dateISO}T12:00:00Z`));
}

/**
 * The end-of-day message, as Telegram HTML.
 *
 * Cash is given its own line everywhere it appears, because that is the number
 * somebody counts against the till. Card is shown beside it so the two visibly
 * add up to the total — a summary you have to do arithmetic on is one nobody
 * checks. Dine-in has a third line because nobody knows how each table paid.
 *
 * Branches are listed separately and then totalled. Adding two kitchens together
 * under one heading hides which one had the night, and the figure for "the
 * branch" would be wrong for both.
 */
export function renderDailySummary(s: DailySummary): string {
  const when = formatSummaryDate(s.dateISO);

  if (s.orders === 0) {
    return [
      `<b>Close of day — ${when}</b>`,
      "",
      "No online orders today.",
    ].join("\n");
  }

  const lines: string[] = [`<b>Close of day — ${when}</b>`, ""];

  for (const b of s.branches) {
    lines.push(`<b>${b.name}</b>`);
    lines.push(`  ${b.orders} ${b.orders === 1 ? "order" : "orders"} · <b>${money(b.totalPence)}</b>`);
    lines.push(`  Cash: ${b.cashOrders} · ${money(b.cashPence)}`);
    lines.push(`  Card: ${b.cardOrders} · ${money(b.cardPence)}`);
    if (b.dineInOrders > 0) lines.push(`  Dine-in: ${b.dineInOrders} · ${money(b.dineInPence)}`);
    lines.push("");
  }

  // Only worth repeating the group figures when there is more than one branch
  // to add up — with one branch it would just be the same numbers twice.
  if (s.branches.length > 1) {
    lines.push(`<b>All branches</b>`);
    lines.push(`  ${s.orders} orders · <b>${money(s.totalPence)}</b>`);
    lines.push(`  Cash: ${s.cashOrders} · ${money(s.cashPence)}`);
    if (s.dineInOrders > 0) lines.push(`  Dine-in: ${s.dineInOrders} · ${money(s.dineInPence)}`);
    lines.push("");
  }

  // A day of nothing but tables still gets the line: saying £0.00 is clearer
  // than leaving the reader to assume the takings are in the drawer.
  if (s.cashOrders > 0 || s.dineInOrders > 0) {
    lines.push(`<i>${money(s.cashPence)} should be in the till.</i>`);
  }
  // Without this, a table that did pay cash makes the drawer look wrong.
  if (s.dineInOrders > 0) {
    lines.push("<i>Plus any dine-in paid in cash — how each table paid is not recorded.</i>");
  }

  return lines.join("\n").trimEnd();
}
