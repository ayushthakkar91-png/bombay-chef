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
  let summary;
  try {
    summary = await getDailySummary(dateISO);
  } catch (e) {
    console.error(`[daily-summary] could not read the orders: ${e instanceof Error ? e.message : String(e)}`);
    // Said in the chat the report is expected in: a missing message looks the
    // same as a quiet night, and nobody is watching the logs.
    const chat = reportsChatId();
    if (isTelegramConfigured() && chat) {
      try {
        await sendTelegramMessage({ chatId: chat, text: "<b>Close of day</b>\nCould not read the orders, totals not available." });
      } catch (sendError) {
        console.error(`[daily-summary] could not send the warning: ${sendError instanceof Error ? sendError.message : String(sendError)}`);
      }
    }
    return NextResponse.json({ error: "Couldn't read the orders." }, { status: 500 });
  }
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
