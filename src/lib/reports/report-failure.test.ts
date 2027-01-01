import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { GET as daily } from "@/app/api/cron/daily-summary/route";
import { GET as weekly } from "@/app/api/cron/weekly-summary/route";

const telegram = vi.hoisted(() => ({
  isTelegramConfigured: vi.fn(() => true),
  reportsChatId: vi.fn(() => "reports-chat"),
  sendTelegramMessage: vi.fn(async (message: { chatId: string; text: string }) => void message),
}));
vi.mock("@/lib/notifications/telegram", () => telegram);

// A database that refuses every order query, so the real summary code throws.
vi.mock("@/lib/supabase/clients", () => ({
  getServiceClient: () => ({
    from: () => {
      const query = {
        select: () => query,
        not: () => query,
        gte: () => query,
        lt: () => query,
        limit: () => query,
        then: (done: (r: unknown) => unknown) => done({ data: null, error: { code: "57014", message: "timeout" } }),
      };
      return query;
    },
  }),
}));

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", "s");
  vi.spyOn(console, "error").mockImplementation(() => {});
  telegram.sendTelegramMessage.mockClear();
  telegram.isTelegramConfigured.mockReturnValue(true);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const call = (route: (request: Request) => Promise<Response>) => route(new Request("http://x/api?secret=s&force=1&date=2026-12-21"));

describe.each([
  ["close-of-day", daily, "Close of day"],
  ["weekly", weekly, "Last week"],
])("the %s report when the orders cannot be read", (_name, route, heading) => {
  it("tells the reports chat, and still fails the run", async () => {
    const res = await call(route);

    expect(res.status).toBe(500);
    expect(telegram.sendTelegramMessage).toHaveBeenCalledTimes(1);
    const { chatId, text } = telegram.sendTelegramMessage.mock.calls[0][0];
    expect(chatId).toBe("reports-chat");
    expect(text).toContain(heading);
    expect(text).toContain("Could not read the orders, totals not available");
    expect(text).not.toContain("£");
  });

  it("still answers 500 when the warning cannot be sent either", async () => {
    telegram.sendTelegramMessage.mockRejectedValueOnce(new Error("telegram down"));
    expect((await call(route)).status).toBe(500);
  });

  it("sends nothing when there is nowhere to send it", async () => {
    telegram.isTelegramConfigured.mockReturnValue(false);
    expect((await call(route)).status).toBe(500);
    expect(telegram.sendTelegramMessage).not.toHaveBeenCalled();
  });
});
