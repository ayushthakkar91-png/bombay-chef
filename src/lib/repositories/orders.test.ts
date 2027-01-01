import { describe, it, expect, vi, beforeEach } from "vitest";

import { getOrderAdmin, listOrdersPage, summariseOrders, type PaymentMethod } from "./orders";

const rows: Record<string, unknown>[] = [
  { total_pence: 4000, payment_method: "cash", source: "web" },
  { total_pence: 2500, payment_method: "card", source: "phone" },
  { total_pence: 6000, payment_method: "cash", source: "dine_in" },
];

const db = vi.hoisted(() => ({ hasSource: true, down: false }));

// Returns only the columns asked for and applies the filters, as the database would.
vi.mock("@/lib/supabase/clients", () => ({
  getServiceClient: () => null,
  getUserClient: async () => ({
    from: () => {
      let columns: string[] = [];
      let single = false;
      const used = new Set<string>();
      const tests: ((r: Record<string, unknown>) => boolean)[] = [];
      const query = {
        select: (list: string) => ((columns = list.split(",").map((c) => c.trim())), query),
        eq: () => query,
        limit: () => query,
        order: () => query,
        range: () => query,
        maybeSingle: () => ((single = true), query),
        in: (col: string, vals: string[]) => (tests.push((r) => vals.includes(r[col] as string)), query),
        neq: (col: string, v: string) => (used.add(col), tests.push((r) => r[col] !== v), query),
        then: (done: (r: { data: unknown; count?: number; error: unknown }) => unknown) => {
          if (db.down) return done({ data: null, error: { code: "57014", message: "timeout" } });
          if (!db.hasSource && (columns.includes("source") || used.has("source")))
            return done({ data: null, error: { code: "42703", message: "column orders.source does not exist" } });
          const found = rows
            .filter((r) => tests.every((t) => t(r)))
            .map((r) => Object.fromEntries(columns.map((c) => [c, r[c]])));
          return done({ data: single ? found[0] : found, count: found.length, error: null });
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

const history = async (payments?: PaymentMethod[]) => {
  const { orders } = await listOrdersPage("balham", { payments, page: 1, pageSize: 500 });
  return { orders, summary: await summariseOrders("balham", { payments }) };
};

describe("order history payment filter", () => {
  it("lists only what the Cash figure counts", async () => {
    const { orders, summary } = await history(["cash"]);
    expect(orders.map((o) => o.totalPence)).toEqual([4000]);
    expect(summary).toMatchObject({ totalPence: 4000, cashPence: 4000, dineInPence: 0 });
  });

  it.each([undefined, ["cash", "card"] as PaymentMethod[]])(
    "keeps tables in the day's trade when payment is not narrowed (%s)",
    async (payments) => {
      const { orders, summary } = await history(payments);
      expect(orders.map((o) => o.source)).toContain("dine_in");
      expect(summary).toMatchObject({ orders: 3, totalPence: 12500, dineInPence: 6000 });
    },
  );

  it("still filters on a database with no source column", async () => {
    db.hasSource = false;
    const { orders, summary } = await history(["cash"]);
    expect(orders).toHaveLength(2);
    expect(summary).toMatchObject({ orders: 2 });
  });
});

describe("a single order in the admin", () => {
  it("says where it came from", async () => {
    expect(await getOrderAdmin("any")).toMatchObject({ source: "web" });
  });

  it("still opens on a database with no source column", async () => {
    db.hasSource = false;
    expect(await getOrderAdmin("any")).toMatchObject({ totalPence: 4000 });
  });
});
