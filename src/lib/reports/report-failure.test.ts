import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

import { GET as daily } from "@/app/api/cron/daily-summary/route";
import { GET as weekly } from "@/app/api/cron/weekly-summary/route";

const telegram = vi.hoisted(() => ({
  isTelegramConfigured: vi.fn(() => true),
  reportsChatId: vi.fn(() => "reports-chat"),
  sendTelegramMessage: vi.fn(async (message: { chatId: string; text: string }) => void message),
}));
vi.mock("@/lib/notifications/telegram", () => telegram);

const world = vi.hoisted(() => ({ database: "refuses" as "refuses" | "missing" | "works", renderThrows: false }));

// The real renderers, with a switch for one of them blowing up.
vi.mock("@/lib/reports/daily-summary-message", async (original) => {
  const real = await original<typeof import("@/lib/reports/daily-summary-message")>();
  return {
    ...real,
    renderDailySummary: (s: Parameters<typeof real.renderDailySummary>[0]) => {
      if (world.renderThrows) throw new Error("bad figure");
      return real.renderDailySummary(s);
    },
  };
});
vi.mock("@/lib/reports/weekly-summary-message", async (original) => {
  const real = await original<typeof import("@/lib/reports/weekly-summary-message")>();
  return {
    ...real,
    renderWeeklySummary: (s: Parameters<typeof real.renderWeeklySummary>[0]) => {
      if (world.renderThrows) throw new Error("bad figure");
      return real.renderWeeklySummary(s);
    },
  };
});

// The real summary code over a database that can refuse, be absent, or be empty.
vi.mock("@/lib/supabase/clients", () => ({
  getServiceClient: () => world.database === "missing" ? null : ({
    from: () => {
      const query = {
        select: () => query,
        not: () => query,
        gte: () => query,
        lt: () => query,
        limit: () => query,
        then: (done: (r: unknown) => unknown) =>
          done(
            world.database === "refuses"
              ? { data: null, error: { code: "57014", message: "timeout" } }
              : { data: [], error: null },
          ),
      };
      return query;
    },
  }),
}));

beforeEach(() => {
  Object.assign(world, { database: "refuses", renderThrows: false });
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

  const sent = () => telegram.sendTelegramMessage.mock.calls.map(([m]) => m.text);

  it("says so when there is no database to read, and does not call it success", async () => {
    world.database = "missing";
    expect((await call(route)).status).toBe(503);
    expect(sent()).toEqual([expect.stringContaining("Could not read the orders, totals not available")]);
  });

  it("says so when the report cannot be written out", async () => {
    Object.assign(world, { database: "works", renderThrows: true });
    expect((await call(route)).status).toBe(500);
    expect(sent()).toEqual([expect.stringContaining("totals not available")]);
  });

  it("says so when Telegram rejects the report itself", async () => {
    world.database = "works";
    telegram.sendTelegramMessage.mockRejectedValueOnce(new Error("message is too long"));
    expect((await call(route)).status).toBe(500);
    expect(sent()).toHaveLength(2);
    expect(sent()[1]).toContain("The report could not be sent");
  });

  it("sends only the report when all is well", async () => {
    world.database = "works";
    expect((await call(route)).status).toBe(200);
    expect(sent()).toHaveLength(1);
    expect(sent()[0]).not.toContain("Could not");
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
