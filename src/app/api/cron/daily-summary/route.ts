import { NextResponse } from "next/server";

import { getDailySummary } from "@/lib/reports/daily-summary";
import { renderDailySummary } from "@/lib/reports/daily-summary-message";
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
 * Sent at 23:45 London, which is why the schedule looks odd. Vercel crons run in
 * UTC, and 23:45 London is 23:45 UTC in winter but 22:45 UTC in summer, so a
 * single entry would drift an hour twice a year and summarise the wrong day. Two
 * entries are scheduled instead, an hour apart, and this route only sends when
 * London's clock is actually in the 23:30–23:59 window. Exactly one of them
 * qualifies on any given day, whichever way the clocks have gone.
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
  const { hour, minute } = londonHourMinute(now);

  // The other cron entry is the one that lines up with 23:45 London today.
  if (!force && !(hour === 23 && minute >= 30)) {
    return NextResponse.json({ ok: true, skipped: `not the close-of-day window (London ${hour}:${String(minute).padStart(2, "0")})` });
  }

  const dateISO = searchParams.get("date") || londonDateISO(now);
  const summary = await getDailySummary(dateISO);
  if (!summary) return NextResponse.json({ error: "Database not connected." }, { status: 503 });

  const text = renderDailySummary(summary);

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
    console.error(`[daily-summary] send failed for ${dateISO}: ${e instanceof Error ? e.message : String(e)}`);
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
