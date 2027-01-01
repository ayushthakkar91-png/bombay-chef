import { describe, it, expect, vi, beforeEach } from "vitest";

import { getDailySummary } from "./daily-summary";

const order = (total_pence: number, payment_method: string, source: string) => ({
  location_id: "balham",
  status: "paid",
  total_pence,
  payment_method,
  source,
});

const rows: Record<string, unknown[]> = {
  orders: [
    order(4000, "cash", "web"),
    order(2500, "card", "phone"),
    order(6000, "cash", "dine_in"),
  ],
  locations: [{ id: "balham", name: "Balham" }],
};

const db = vi.hoisted(() => ({ hasSource: true, down: false }));

// Returns only the columns asked for, so a count that depends on a column the
// query forgot to select fails here as it would against the database.
vi.mock("@/lib/supabase/clients", () => ({
  getServiceClient: () => ({
    from: (table: string) => {
      let columns: string[] = [];
      const query = {
        select: (list: string) => ((columns = list.split(",").map((c) => c.trim())), query),
        not: () => query,
        gte: () => query,
        lt: () => query,
        limit: () => query,
        then: (done: (r: { data: unknown[] | null; error: unknown }) => unknown) => {
          if (table === "orders" && db.down) return done({ data: null, error: { code: "57014", message: "timeout" } });
          if (!db.hasSource && columns.includes("source"))
            return done({ data: null, error: { code: "42703", message: "column orders.source does not exist" } });
          return done({
            data: (rows[table] as Record<string, unknown>[]).map((r) =>
              Object.fromEntries(columns.map((c) => [c, r[c]])),
            ),
            error: null,
          });
        },
      };
      return query;
    },
  }),
}));

beforeEach(() => Object.assign(db, { hasSource: true, down: false }));

describe("counting a day that had table orders", () => {
  it("counts dine-in as trade, but as neither cash nor card", async () => {
    const s = await getDailySummary("2026-12-21");
    const figures = {
      orders: 3,
      totalPence: 12500,
      cashOrders: 1,
      cashPence: 4000,
      dineInOrders: 1,
      dineInPence: 6000,
    };

    expect(s).toMatchObject(figures);
    expect(s?.branches[0]).toMatchObject({ ...figures, cardOrders: 1, cardPence: 2500 });
  });

  it("still counts the day on a database with no source column", async () => {
    db.hasSource = false;
    expect(await getDailySummary("2026-12-21")).toMatchObject({ orders: 3, totalPence: 12500, dineInOrders: 0 });
  });

  it("fails rather than reporting a quiet day when the orders cannot be read", async () => {
    db.down = true;
    await expect(getDailySummary("2026-12-21")).rejects.toThrow("timeout");
  });
});
