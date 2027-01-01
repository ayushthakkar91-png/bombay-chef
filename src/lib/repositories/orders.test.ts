import { describe, it, expect, vi, beforeEach } from "vitest";

import { summariseOrders } from "./orders";

const rows: Record<string, unknown>[] = [
  { total_pence: 4000, payment_method: "cash", source: "web" },
  { total_pence: 2500, payment_method: "card", source: "phone" },
  { total_pence: 6000, payment_method: "cash", source: "dine_in" },
];

const db = vi.hoisted(() => ({ hasSource: true, down: false }));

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
        then: (done: (r: { data: unknown[] | null; error: unknown }) => unknown) => {
          if (db.down) return done({ data: null, error: { code: "57014", message: "timeout" } });
          if (!db.hasSource && columns.includes("source"))
            return done({ data: null, error: { code: "42703", message: "column orders.source does not exist" } });
          return done({ data: rows.map((r) => Object.fromEntries(columns.map((c) => [c, r[c]]))), error: null });
        },
      };
      return query;
    },
  }),
}));

beforeEach(() => Object.assign(db, { hasSource: true, down: false }));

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

  it("still totals on a database with no source column", async () => {
    db.hasSource = false;
    expect(await summariseOrders("balham", {})).toMatchObject({ orders: 3, totalPence: 12500 });
  });

  it("returns no totals rather than zeros when the orders cannot be read", async () => {
    db.down = true;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await summariseOrders("balham", {})).toBeNull();
  });
});
