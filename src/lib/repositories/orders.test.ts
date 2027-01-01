import { describe, it, expect, vi } from "vitest";

import { summariseOrders } from "./orders";

const rows: Record<string, unknown>[] = [
  { total_pence: 4000, payment_method: "cash", source: "web" },
  { total_pence: 2500, payment_method: "card", source: "phone" },
  { total_pence: 6000, payment_method: "cash", source: "dine_in" },
];

// Returns only the columns asked for, as the database would.
vi.mock("@/lib/supabase/clients", () => ({
  getServiceClient: () => null,
  getUserClient: async () => ({
    from: () => {
      let columns: string[] = [];
      const query = {
        select: (list: string) => ((columns = list.split(",").map((c) => c.trim())), query),
        eq: () => query,
        limit: () => query,
        then: (done: (r: { data: unknown[] }) => unknown) =>
          done({ data: rows.map((r) => Object.fromEntries(columns.map((c) => [c, r[c]]))) }),
      };
      return query;
    },
  }),
}));

describe("order history totals", () => {
  it("does not add a table's bill to the cash figure", async () => {
    expect(await summariseOrders("balham", {})).toMatchObject({
      orders: 3,
      totalPence: 12500,
      cashPence: 4000,
      cardPence: 2500,
      dineInPence: 6000,
    });
  });
});
