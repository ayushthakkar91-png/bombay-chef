import { describe, it, expect, vi } from "vitest";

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
        then: (done: (r: { data: unknown[] }) => unknown) =>
          done({
            data: (rows[table] as Record<string, unknown>[]).map((r) =>
              Object.fromEntries(columns.map((c) => [c, r[c]])),
            ),
          }),
      };
      return query;
    },
  }),
}));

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
});
