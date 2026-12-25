import { describe, it, expect } from "vitest";

import {
  closedMessage,
  isOpenAt,
  isValidSlot,
  londonDateOf,
  nextOpening,
  slotsForToday,
  type DateOverride,
  type DayHours,
} from "./hours";

/** The ordinary week: both fulfilments 17:30, closing 22:45 / 22:30. */
const HOURS: DayHours[] = [
  ...[0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ fulfilment: "collection" as const, weekday, opensAt: "17:30", closesAt: "22:45", isOpen: true })),
  ...[0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ fulfilment: "delivery" as const, weekday, opensAt: "17:30", closesAt: "22:30", isOpen: true })),
];

/** Christmas Day 2026 is a Friday. London is on GMT, so London time == UTC. */
const XMAS = "2026-12-25";
const at = (hhmm: string) => new Date(`${XMAS}T${hhmm}:00Z`);

const openFrom3: DateOverride[] = [
  { dateISO: XMAS, fulfilment: "collection", opensAt: "15:00", closesAt: "21:00", isOpen: true },
  { dateISO: XMAS, fulfilment: "delivery", opensAt: "15:00", closesAt: "20:30", isOpen: true },
];

describe("londonDateOf", () => {
  it("reads the London calendar date, not the UTC one", () => {
    // 00:30 London in summer is 23:30 UTC the day before. The override for the
    // 25th has to still be found half an hour after midnight.
    expect(londonDateOf(new Date("2026-06-24T23:30:00Z"))).toBe("2026-06-25");
  });
});

describe("an override that opens the branch early", () => {
  it("is closed at 15:30 on the usual hours", () => {
    expect(isOpenAt(HOURS, at("15:30"), "delivery")).toBe(false);
  });

  it("is open at 15:30 once the date is overridden", () => {
    expect(isOpenAt(HOURS, at("15:30"), "delivery", openFrom3)).toBe(true);
  });

  it("closes at the override's own closing time, not the weekday's", () => {
    // Delivery normally runs to 22:30; Christmas stops at 20:30.
    expect(isOpenAt(HOURS, at("21:00"), "delivery", openFrom3)).toBe(false);
    expect(isOpenAt(HOURS, at("21:00"), "delivery")).toBe(true);
  });

  it("offers slots from the override's opening time", () => {
    const slots = slotsForToday(HOURS, at("14:00"), "delivery", { leadMinutes: 45 }, openFrom3);
    expect(slots.length).toBeGreaterThan(0);
    expect(slots[0].toISOString()).toBe("2026-12-25T15:00:00.000Z");
  });

  it("accepts a slot the override allows and refuses one it does not", () => {
    const inside = new Date("2026-12-25T16:00:00Z");
    const outside = new Date("2026-12-25T22:00:00Z"); // past the 20:30 close
    const opts = { leadMinutes: 45 };
    expect(isValidSlot(HOURS, at("14:00"), inside, "delivery", opts, openFrom3)).toBe(true);
    expect(isValidSlot(HOURS, at("14:00"), outside, "delivery", opts, openFrom3)).toBe(false);
  });
});

describe("an override that closes the branch", () => {
  const shut: DateOverride[] = [
    { dateISO: XMAS, fulfilment: "collection", opensAt: "17:30", closesAt: "22:45", isOpen: false },
    { dateISO: XMAS, fulfilment: "delivery", opensAt: "17:30", closesAt: "22:30", isOpen: false },
  ];

  it("takes no orders even during the usual hours", () => {
    expect(isOpenAt(HOURS, at("19:00"), "delivery", shut)).toBe(false);
    expect(slotsForToday(HOURS, at("19:00"), "delivery", { leadMinutes: 45 }, shut)).toEqual([]);
  });

  it("points at the next day that is open", () => {
    const next = nextOpening(HOURS, at("19:00"), "delivery", shut);
    expect(next?.toISOString()).toBe("2026-12-26T17:30:00.000Z");
  });

  it("names the weekday when the reopening is further off than tomorrow", () => {
    const shutTwoDays: DateOverride[] = [
      ...shut,
      { dateISO: "2026-12-26", fulfilment: "delivery", opensAt: "17:30", closesAt: "22:30", isOpen: false },
    ];
    expect(closedMessage(HOURS, at("19:00"), "delivery", shutTwoDays)).toBe(
      "We're closed just now — ordering opens Sunday at 17:30.",
    );
  });
});

describe("scope", () => {
  it("leaves the other fulfilment on its usual hours", () => {
    const deliveryOnly: DateOverride[] = [
      { dateISO: XMAS, fulfilment: "delivery", opensAt: "15:00", closesAt: "20:30", isOpen: true },
    ];
    expect(isOpenAt(HOURS, at("16:00"), "delivery", deliveryOnly)).toBe(true);
    expect(isOpenAt(HOURS, at("16:00"), "collection", deliveryOnly)).toBe(false);
  });

  it("leaves other dates alone — the following Friday is unchanged", () => {
    // The whole point: editing the Friday weekday row would have moved this.
    const nextFriday = new Date("2027-01-01T16:00:00Z");
    expect(isOpenAt(HOURS, nextFriday, "delivery", openFrom3)).toBe(false);
    expect(isOpenAt(HOURS, new Date("2027-01-01T18:00:00Z"), "delivery", openFrom3)).toBe(true);
  });

  it("behaves exactly as before when no overrides are given", () => {
    expect(isOpenAt(HOURS, at("16:00"), "delivery", [])).toBe(isOpenAt(HOURS, at("16:00"), "delivery"));
    expect(isOpenAt(HOURS, at("19:00"), "delivery", [])).toBe(isOpenAt(HOURS, at("19:00"), "delivery"));
  });
});
