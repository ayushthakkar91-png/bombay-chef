import { NextResponse } from "next/server";

import { getWeeklySummary } from "@/lib/reports/weekly-summary";
import { renderWeeklySummary } from "@/lib/reports/weekly-summary-message";
import { isTelegramConfigured, reportsChatId, sendTelegramMessage } from "@/lib/notifications/telegram";
import { londonDateISO } from "@/lib/reservations/time";

export const dynamic = "force-dynamic";

/** London weekday and hour for an instant. 1 = Monday. */
function londonWhen(d: Date): { weekday: number; hour: number } {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
    hour: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const wd = parts.find((p) => p.type === "weekday")?.value ?? "";
  return {
    weekday: names.indexOf(wd),
    hour: Number(parts.find((p) => p.type === "hour")?.value ?? "-1"),
  };
}

/**
 * GET /api/cron/weekly-summary — Monday morning, last week against the one before.
 *
 * Orders, takings and cash for the week that finished yesterday, each with its
 * change on the previous week, then the same split by branch. Both weeks are
 * complete Monday-to-Sunday, so the comparison is like for like.
 *
 * Sent at 09:00 London on Mondays. As with the close-of-day message, Vercel
 * crons run in UTC and 09:00 London is 09:00 UTC in winter but 08:00 in summer,
 * so two entries are scheduled an hour apart and this route only sends when
 * London says it is Monday and the hour is 9. Exactly one qualifies.
 *
 * `?force=1` sends immediately whatever the day. `?date=` picks the Monday to
 * report from. Both still require the secret.
 *
 * Protected by CRON_SECRET; 503 if unset.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "CRON_SECRET not configured." }, { status: 503 });

  const { searchParams } = new URL(request.url);
  const provided = searchParams.get("secret") || request.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (provided !== secret) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const now = new Date();
  const force = searchParams.get("force") === "1";
  const { weekday, hour } = londonWhen(now);

  if (!force && !(weekday === 1 && hour === 9)) {
    return NextResponse.json({ ok: true, skipped: `not Monday 09:00 London (weekday ${weekday}, hour ${hour})` });
  }

  const todayISO = searchParams.get("date") || londonDateISO(now);
  const summary = await getWeeklySummary(todayISO);
  if (!summary) return NextResponse.json({ error: "Database not connected." }, { status: 503 });

  const text = renderWeeklySummary(summary);

  const chatId = reportsChatId();
  if (!isTelegramConfigured() || !chatId) {
    return NextResponse.json({ ok: true, sent: false, reason: "Telegram not configured", summary });
  }

  try {
    await sendTelegramMessage({ chatId, text });
  } catch (e) {
    console.error(`[weekly-summary] send failed: ${e instanceof Error ? e.message : String(e)}`);
    return NextResponse.json({ error: "Couldn't send the summary." }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    sent: true,
    week: `${summary.thisWeek.startISO}..${summary.thisWeek.endISO}`,
    orders: summary.thisWeek.orders,
    totalPence: summary.thisWeek.totalPence,
    previousOrders: summary.lastWeek.orders,
    previousTotalPence: summary.lastWeek.totalPence,
  });
}
