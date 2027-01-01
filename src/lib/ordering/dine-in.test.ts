import { describe, it, expect } from "vitest";

import { validateDineInOrder, type DineInOrderInput } from "./dine-in";

const base: DineInOrderInput = {
  locationId: "loc", locationSlug: "balham", tableNumber: "12",
  lines: [{ itemId: "i1", modifierIds: [], modifierNames: [], qty: 1 }],
  idempotencyKey: "0123456789abcdef0123456789abcdef",
};

describe("validateDineInOrder", () => {
  it("accepts a table with something on it", () => {
    expect(validateDineInOrder(base)).toBeNull();
  });

  it("refuses a blank table number", () => {
    expect(validateDineInOrder({ ...base, tableNumber: "  " }))
      .toBe("Which table is this for?");
  });

  it("refuses an empty order", () => {
    expect(validateDineInOrder({ ...base, lines: [] }))
      .toBe("Nothing on the order yet.");
  });

  it("refuses a table number too long for a ticket", () => {
    expect(validateDineInOrder({ ...base, tableNumber: "x".repeat(17) }))
      .toBe("That table number is too long.");
  });

  it("lets the same table be sent twice, as two rounds", () => {
    // Two waiters, or a second round. The only thing that may collapse two
    // sends into one is the idempotency key, never the table number.
    const a = { ...base, idempotencyKey: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" };
    const b = { ...base, idempotencyKey: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" };
    expect(validateDineInOrder(a)).toBeNull();
    expect(validateDineInOrder(b)).toBeNull();
  });

  it("refuses a stale idempotency key", () => {
    expect(validateDineInOrder({ ...base, idempotencyKey: "short" }))
      .toBe("Please reload the page and try again.");
  });
});
