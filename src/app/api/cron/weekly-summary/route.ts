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
 * Scheduled once, 09:00 UTC on Mondays, which London reads as 09:00 in winter
 * and 10:00 in summer. Both are Monday morning and the week being reported is
 * the one that ended yesterday either way, so the hour does not have to be
 * pinned. Vercel rejects multi-entry and comma-list schedules here, so a plain
 * single hour is the only shape available.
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

  // Scheduled 0 9 * * 1 UTC: Monday 09:00 London in winter, 10:00 in summer.
  // Either is a Monday morning, which is all this needs — the week it reports
  // is the one that ended yesterday regardless of the hour.
  if (!force && !(weekday === 1 && hour >= 8 && hour <= 11)) {
    return NextResponse.json({ ok: true, skipped: `not Monday morning in London (weekday ${weekday}, hour ${hour})` });
  }

  const todayISO = searchParams.get("date") || londonDateISO(now);
  let summary;
  try {
    summary = await getWeeklySummary(todayISO);
  } catch (e) {
    console.error(`[weekly-summary] could not read the orders: ${e instanceof Error ? e.message : String(e)}`);
    // Said in the chat the report is expected in: a missing message looks the
    // same as a quiet night, and nobody is watching the logs.
    const chat = reportsChatId();
    if (isTelegramConfigured() && chat) {
      try {
        await sendTelegramMessage({ chatId: chat, text: "<b>Last week</b>\nCould not read the orders, totals not available." });
      } catch (sendError) {
        console.error(`[weekly-summary] could not send the warning: ${sendError instanceof Error ? sendError.message : String(sendError)}`);
      }
    }
    return NextResponse.json({ error: "Couldn't read the orders." }, { status: 500 });
  }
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
