import { describe, it, expect, vi, beforeEach } from "vitest";

import { priceCart } from "./pricing";

// A stand-in for the database, so the real priceCart runs. Filters are ignored:
// each test sets exactly the rows its query should come back with.
const db = vi.hoisted(() => ({ tables: {} as Record<string, unknown> }));

vi.mock("@/lib/supabase/clients", () => ({
  getServiceClient: () => ({
    from(table: string) {
      const result = { data: db.tables[table] ?? [], error: null };
      const query = {
        select: () => query,
        eq: () => query,
        in: () => query,
        maybeSingle: async () => result,
        then: (resolve: (r: typeof result) => unknown) => resolve(result),
      };
      return query;
    },
  }),
}));

const lines = [{ itemId: "dish", qty: 2, modifierIds: [] }];

beforeEach(() => {
  db.tables = {
    // A branch with website collection switched off, as Kilburn is seeded.
    locations: {
      id: "branch",
      collection_enabled: false,
      delivery_enabled: false,
      delivery_fee_pence: 0,
      min_order_pence: 0,
      prep_time_min: 20,
      delivery_time_min: 30,
      free_delivery_over_pence: null,
    },
    menu_items: [{ id: "dish", name: "Lamb Bhuna", price_pence: 950, is_available: true }],
  };
});

describe("priceCart and the website's collection switch", () => {
  it("refuses collection by default, as web and phone orders call it", async () => {
    const refusal = { ok: false, error: "Collection isn't available here." };
    expect(await priceCart("branch", "collection", lines, undefined, null, undefined)).toEqual(refusal);
    expect(await priceCart("branch", "collection", lines, null, null, null)).toEqual(refusal);
  });

  it("prices an order taken on the premises", async () => {
    const price = await priceCart("branch", "collection", lines, null, null, 0, true);
    expect(price).toMatchObject({ ok: true, totalPence: 1900, deliveryFeePence: 0 });
  });

  it("still refuses a dish marked off when taken on the premises", async () => {
    db.tables.location_menu_items = [{ item_id: "dish", is_available: false, price_pence_override: null }];
    const price = await priceCart("branch", "collection", lines, null, null, 0, true);
    expect(price).toEqual({ ok: false, error: "“Lamb Bhuna” is no longer available." });
  });

  it("leaves the delivery switch alone", async () => {
    const price = await priceCart("branch", "delivery", lines, null, null, 0, true);
    expect(price).toEqual({ ok: false, error: "Delivery isn't available here." });
  });
});
