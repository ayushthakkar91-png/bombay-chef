import type { WeeklySummary, WeekTotals } from "./weekly-summary";

const money = (pence: number) => `£${(pence / 100).toFixed(2)}`;

const day = (dateISO: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short" })
    .format(new Date(`${dateISO}T12:00:00Z`));

const range = (w: WeekTotals) => `${day(w.startISO)} – ${day(w.endISO)}`;

/**
 * "+12%", "−8%", or "—" when last week was zero.
 *
 * A rise from nothing is not a percentage, and printing "+100%" or "+∞%" for a
 * week that follows a closed one would be a number nobody can act on.
 */
export function changeLabel(now: number, before: number): string {
  if (before === 0) return now === 0 ? "—" : "new";
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return "level";
  return `${pct > 0 ? "+" : "−"}${Math.abs(pct)}%`;
}

/**
 * The Monday-morning week-on-week message, as Telegram HTML.
 *
 * Both weeks are complete Monday-to-Sunday weeks, so the comparison is like for
 * like. Each figure carries its change beside it rather than in a separate
 * block, so there is nothing to cross-reference.
 */
export function renderWeeklySummary(s: WeeklySummary): string {
  const { thisWeek: a, lastWeek: b } = s;

  const lines: string[] = [
    `<b>Last week — ${range(a)}</b>`,
    "",
    `Orders: <b>${a.orders}</b>  (${changeLabel(a.orders, b.orders)})`,
    `Takings: <b>${money(a.totalPence)}</b>  (${changeLabel(a.totalPence, b.totalPence)})`,
    `Cash: ${a.cashOrders} · ${money(a.cashPence)}`,
    "",
    `<i>Week before — ${range(b)}: ${b.orders} orders · ${money(b.totalPence)}</i>`,
  ];

  if (a.byBranch.length > 1) {
    lines.push("", "<b>By branch</b>");
    for (const br of a.byBranch) {
      const prior = b.byBranch.find((x) => x.name === br.name);
      const delta = prior ? `  (${changeLabel(br.totalPence, prior.totalPence)})` : "";
      lines.push(`  ${br.name}: ${br.orders} · <b>${money(br.totalPence)}</b>${delta}`);
    }
  }

  if (a.orders === 0) {
    lines.push("", "<i>No online orders at all last week — worth checking the ordering switch is on.</i>");
  }

  return lines.join("\n");
}
