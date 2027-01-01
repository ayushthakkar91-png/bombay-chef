import "server-only";

import { isTelegramConfigured, reportsChatId, sendTelegramMessage } from "@/lib/notifications/telegram";

/**
 * The owner learns a report job ran by receiving a message. Every path that
 * ends without one is indistinguishable from a quiet night, so every path must
 * either send the report or send the reason there isn't one.
 *
 * Never throws: it is called from paths that have already failed, and the
 * route still has to answer with that failure.
 */
export async function warnNoReport(heading: "Close of day" | "Last week", reason: string, cause: unknown): Promise<void> {
  console.error(`[report] ${heading}: ${reason}`, cause instanceof Error ? cause.message : cause);
  const chatId = reportsChatId();
  if (!isTelegramConfigured() || !chatId) return;
  try {
    await sendTelegramMessage({ chatId, text: `<b>${heading}</b>\n${reason}` });
  } catch (e) {
    console.error(`[report] ${heading}: could not send the warning`, e instanceof Error ? e.message : e);
  }
}
