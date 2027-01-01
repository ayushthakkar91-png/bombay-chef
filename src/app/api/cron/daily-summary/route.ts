import { NextResponse } from "next/server";

import { getDailySummary } from "@/lib/reports/daily-summary";
import { renderDailySummary } from "@/lib/reports/daily-summary-message";
import { warnNoReport } from "@/lib/reports/report-failure";
import { isTelegramConfigured, reportsChatId, sendTelegramMessage } from "@/lib/notifications/telegram";
import { londonDateISO } from "@/lib/reservations/time";

export const dynamic = "force-dynamic";

/** London wall-clock hour and minute for an instant. */
function londonHourMinute(d: Date): { hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? "-1");
  return { hour: get("hour"), minute: get("minute") };
}

/**
 * GET /api/cron/daily-summary — the close-of-day message to the restaurant chat.
 *
 * How many orders, what they came to, and how much of that was cash — per
 * branch, then totalled. The cash figure is the one that should match the till.
 *
 * Scheduled once, at 23:45 UTC. London reads that as 23:45 in winter and 00:45
 * in summer, and both are the right moment to close the day — all that differs
 * is which date the takings belong to, so the route decides that rather than
 * the schedule.
 *
 * An earlier version used two entries an hour apart to pin it to 23:45 London
 * year round. Vercel rejected the deploy outright, both with two entries
 * sharing a path and with a comma hour list. Every schedule that works in this
 * file is a plain single hour, so that is what this uses.
 *
 * `?force=1` sends immediately whatever the time, for testing. `?date=` picks a
 * specific London day. Both still require the secret.
 *
 * Protected by CRON_SECRET (Vercel sends it as a Bearer token); 503 if unset.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET not configured." }, { status: 503 });

  const { searchParams } = new URL(request.url);
  const provided = searchParams.get("secret") || request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (provided !== secret) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const now = new Date();
  const force = searchParams.get("force") === "1";
  const { hour } = londonHourMinute(now);

  // Scheduled 45 23 * * * UTC, which London reads as 23:45 in winter and 00:45
  // in summer. Both are the right moment — the difference is only which day
  // they belong to, and that is decided below rather than by another entry.
  if (!force && hour !== 23 && hour !== 0) {
    return NextResponse.json({ ok: true, skipped: `not the close-of-day window (London hour ${hour})` });
  }

  // Past midnight in London the day being closed is the one that just ended.
  const closing = hour === 0 ? new Date(now.getTime() - 2 * 60 * 60 * 1000) : now;
  const dateISO = searchParams.get("date") || londonDateISO(closing);
  const unreadable = "Could not read the orders, totals not available.";
  let summary;
  let text = "";
  try {
    summary = await getDailySummary(dateISO);
    if (summary) text = renderDailySummary(summary);
  } catch (e) {
    await warnNoReport("Close of day", unreadable, e);
    return NextResponse.json({ error: "Couldn't build the summary." }, { status: 500 });
  }
  if (!summary) {
    await warnNoReport("Close of day", unreadable, "database not connected");
    return NextResponse.json({ error: "Database not connected." }, { status: 503 });
  }

  const chatId = reportsChatId();
  if (!isTelegramConfigured() || !chatId) {
    // Still answer 200: the figures were gathered, there is simply nowhere to
    // send them. A cron that reports failure for a missing optional integration
    // would cry wolf every night.
    return NextResponse.json({ ok: true, sent: false, reason: "Telegram not configured", dateISO, summary });
  }

  try {
    await sendTelegramMessage({ chatId, text });
  } catch (e) {
    await warnNoReport("Close of day", "The report could not be sent.", e);
    return NextResponse.json({ error: "Couldn't send the summary." }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    sent: true,
    dateISO,
    orders: summary.orders,
    totalPence: summary.totalPence,
    cashOrders: summary.cashOrders,
    cashPence: summary.cashPence,
    branches: summary.branches.length,
  });
}
