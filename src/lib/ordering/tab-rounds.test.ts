import { describe, it, expect } from "vitest";

import { roundKey, looseAfterStamp } from "./tab-rounds";
import { validateDineInOrder } from "./dine-in";

const TAB = "11111111-1111-4111-8111-111111111111";
const ORDER = "99999999-9999-4999-8999-999999999999";

describe("roundKey", () => {
  it("is the same on both tablets sending the same round", () => {
    // The whole point: two waiters, one key, one order, one kitchen ticket.
    expect(roundKey(TAB, ["a", "b", "c"])).toBe(roundKey(TAB, ["a", "b", "c"]));
  });

  it("does not depend on the order the lines were read in", () => {
    expect(roundKey(TAB, ["c", "a", "b"])).toBe(roundKey(TAB, ["a", "b", "c"]));
  });

  it("changes when the round does, so the next round is a new order", () => {
    expect(roundKey(TAB, ["a", "b"])).not.toBe(roundKey(TAB, ["a", "b", "c"]));
    expect(roundKey(TAB, ["a"])).not.toBe(roundKey(TAB, ["b"]));
  });

  it("does not collide across tables", () => {
    const other = "22222222-2222-4222-8222-222222222222";
    expect(roundKey(TAB, ["a", "b"])).not.toBe(roundKey(other, ["a", "b"]));
  });

  it("passes the key check the dine-in order already makes", () => {
    // A key validateDineInOrder rejects would turn every send on every table
    // into "please reload the page", which is why the shape is not free.
    const error = validateDineInOrder({
      locationId: "loc",
      locationSlug: "balham",
      tableNumber: "T6",
      lines: [{ itemId: "i", modifierIds: [], modifierNames: [], qty: 1 }],
      idempotencyKey: roundKey(TAB, ["a", "b"]),
    });
    expect(error).toBeNull();
  });
});

describe("looseAfterStamp", () => {
  it("is empty when every line was stamped", () => {
    expect(looseAfterStamp(["a", "b"], ["a", "b"], [], ORDER)).toEqual([]);
  });

  it("forgives a line the other tablet stamped with the same order", () => {
    // Both waiters sent the same round, so both are holding this order id.
    // The loser stamped nothing and must still report success.
    expect(looseAfterStamp(["a", "b"], [], [
      { id: "a", sentOrderId: ORDER },
      { id: "b", sentOrderId: ORDER },
    ], ORDER)).toEqual([]);
  });

  it("reports a line that went out with a different order", () => {
    expect(looseAfterStamp(["a", "b"], ["a"], [{ id: "b", sentOrderId: "other" }], ORDER)).toEqual(["b"]);
  });

  it("reports a line still unsent — the one that gets cooked twice", () => {
    expect(looseAfterStamp(["a", "b"], ["a"], [{ id: "b", sentOrderId: null }], ORDER)).toEqual(["b"]);
  });

  it("reports a line the re-read could not find at all", () => {
    // Nothing proves it was stamped, so it does not get the benefit of doubt.
    expect(looseAfterStamp(["a", "b"], ["a"], [], ORDER)).toEqual(["b"]);
  });
});
