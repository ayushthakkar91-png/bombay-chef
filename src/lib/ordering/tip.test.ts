import { describe, expect, it } from "vitest";

import { MAX_TIP_PENCE, validateTip } from "./tip";

const SUBTOTAL = 3000; // £30 of food

describe("validateTip", () => {
  it("treats no tip as no tip", () => {
    expect(validateTip(undefined, "delivery", SUBTOTAL)).toBe(0);
    expect(validateTip(null, "delivery", SUBTOTAL)).toBe(0);
    expect(validateTip(0, "delivery", SUBTOTAL)).toBe(0);
  });

  it("accepts an ordinary tip", () => {
    expect(validateTip(200, "delivery", SUBTOTAL)).toBe(200);
    expect(validateTip(1, "delivery", SUBTOTAL)).toBe(1);
  });

  it("drops a tip on collection instead of failing the order", () => {
    // The customer chose a tip and then switched to collection. There is no
    // driver, but there is no reason to stop them paying either.
    expect(validateTip(300, "collection", SUBTOTAL)).toBe(0);
  });

  it("refuses a tip that is not a whole number of pence", () => {
    expect(validateTip(150.5, "delivery", SUBTOTAL)).toBeNull();
    expect(validateTip(Number.NaN, "delivery", SUBTOTAL)).toBeNull();
    expect(validateTip(Number.POSITIVE_INFINITY, "delivery", SUBTOTAL)).toBeNull();
  });

  it("refuses a negative tip, which would discount the order", () => {
    expect(validateTip(-500, "delivery", SUBTOTAL)).toBeNull();
  });

  it("refuses more than the cap", () => {
    expect(validateTip(MAX_TIP_PENCE, "delivery", MAX_TIP_PENCE)).toBe(MAX_TIP_PENCE);
    expect(validateTip(MAX_TIP_PENCE + 1, "delivery", 100000)).toBeNull();
  });

  it("refuses a tip larger than the food, which is almost always a typo", () => {
    // £30 of food, £40 "tip" — a mistyped total, not generosity.
    expect(validateTip(4000, "delivery", SUBTOTAL)).toBeNull();
    expect(validateTip(SUBTOTAL, "delivery", SUBTOTAL)).toBe(SUBTOTAL);
  });
});
