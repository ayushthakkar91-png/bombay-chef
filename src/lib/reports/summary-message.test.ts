import { describe, it, expect } from "vitest";

import { renderDailySummary } from "./daily-summary-message";
import { renderWeeklySummary } from "./weekly-summary-message";
import { changeLabel } from "./weekly-summary-message";
import { mondayOnOrBefore } from "./weekly-summary";
import type { DailySummary } from "./daily-summary";
import type { WeeklySummary } from "./weekly-summary";

const branch = (name: string, orders: number, totalPence: number, cashOrders: number, cashPence: number) => ({
  locationId: name.toLowerCase(),
  name,
  orders,
  totalPence,
  cashOrders,
  cashPence,
  cardOrders: orders - cashOrders,
  cardPence: totalPence - cashPence,
  dineInOrders: 0,
  dineInPence: 0,
});

/** One branch, so the overrides apply to it and to the group totals alike. */
const summary = (overrides: Partial<Omit<DailySummary, "dateISO" | "branches">>): DailySummary => {
  const totals = {
    orders: 5,
    totalPence: 10000,
    cashOrders: 0,
    cashPence: 0,
    dineInOrders: 0,
    dineInPence: 0,
    ...overrides,
  };
  return {
    dateISO: "2026-12-21",
    branches: [{ ...branch("Balham", 0, 0, 0, 0), ...totals }],
    ...totals,
  };
};

describe("close-of-day message", () => {
  const twoBranches: DailySummary = {
    dateISO: "2026-12-21",
    branches: [branch("Balham", 12, 24500, 4, 7200), branch("Battersea", 7, 13100, 2, 3000)],
    orders: 19,
    totalPence: 37600,
    cashOrders: 6,
    cashPence: 10200,
    dineInOrders: 0,
    dineInPence: 0,
  };

  it("gives each branch its own figures", () => {
    const out = renderDailySummary(twoBranches);
    expect(out).toContain("Balham");
    expect(out).toContain("12 orders · <b>£245.00</b>");
    expect(out).toContain("Battersea");
    expect(out).toContain("7 orders · <b>£131.00</b>");
  });

  it("totals the branches", () => {
    const out = renderDailySummary(twoBranches);
    expect(out).toContain("19 orders · <b>£376.00</b>");
  });

  it("calls out the cash that should be in the till", () => {
    const out = renderDailySummary(twoBranches);
    expect(out).toContain("£102.00 should be in the till.");
  });

  it("splits cash from card so they add up to the total", () => {
    const out = renderDailySummary(twoBranches);
    expect(out).toContain("Cash: 4 · £72.00");
    expect(out).toContain("Card: 8 · £173.00"); // 12 − 4 orders, £245 − £72
  });

  it("does not repeat itself when there is only one branch", () => {
    const one: DailySummary = {
      dateISO: "2026-12-21",
      branches: [branch("Balham", 3, 5000, 1, 1500)],
      orders: 3,
      totalPence: 5000,
      cashOrders: 1,
      cashPence: 1500,
      dineInOrders: 0,
      dineInPence: 0,
    };
    expect(renderDailySummary(one)).not.toContain("All branches");
  });

  it("says so plainly on a day with nothing", () => {
    const none: DailySummary = { dateISO: "2026-12-25", branches: [], orders: 0, totalPence: 0, cashOrders: 0, cashPence: 0, dineInOrders: 0, dineInPence: 0 };
    const out = renderDailySummary(none);
    expect(out).toContain("No online orders today.");
    expect(out).not.toContain("should be in the till");
  });

  it("leaves the till line out when every order was card", () => {
    const cardOnly: DailySummary = {
      dateISO: "2026-12-21",
      branches: [branch("Balham", 5, 9000, 0, 0)],
      orders: 5,
      totalPence: 9000,
      cashOrders: 0,
      cashPence: 0,
      dineInOrders: 0,
      dineInPence: 0,
    };
    expect(renderDailySummary(cardOnly)).not.toContain("should be in the till");
  });
});

describe("dine-in in the close-of-day message", () => {
  it("keeps dine-in out of the till figure", () => {
    const s = summary({ cashPence: 4000, cashOrders: 2, dineInPence: 6000, dineInOrders: 3 });
    const text = renderDailySummary(s);
    expect(text).toContain("£40.00 should be in the till.");
    expect(text).not.toContain("£100.00 should be in the till.");
  });

  it("shows dine-in on its own line when there was any", () => {
    expect(renderDailySummary(summary({ dineInOrders: 3, dineInPence: 6000 })))
      .toContain("Dine-in: 3 · £60.00");
  });

  it("says nothing about dine-in on a day with none", () => {
    expect(renderDailySummary(summary({ dineInOrders: 0, dineInPence: 0 })))
      .not.toContain("Dine-in");
  });

  it("still reads correctly when dine-in was the only trade", () => {
    const text = renderDailySummary(summary({ orders: 3, totalPence: 6000, dineInOrders: 3, dineInPence: 6000 }));
    expect(text).toContain("Dine-in: 3 · £60.00");
    expect(text).toContain("£0.00 should be in the till.");
  });

  it("bounds how much more a table paying cash could put in the drawer", () => {
    expect(renderDailySummary(summary({ dineInOrders: 3, dineInPence: 6000 })))
      .toContain("Plus up to £60.00 if tables paid cash");
  });

  it("adds dine-in across branches", () => {
    const out = renderDailySummary({
      dateISO: "2026-12-21",
      branches: [
        { ...branch("Balham", 3, 7000, 1, 1000), cardOrders: 0, cardPence: 0, dineInOrders: 2, dineInPence: 6000 },
        { ...branch("Battersea", 2, 3500, 1, 2000), cardOrders: 0, cardPence: 0, dineInOrders: 1, dineInPence: 1500 },
      ],
      orders: 5,
      totalPence: 10500,
      cashOrders: 2,
      cashPence: 3000,
      dineInOrders: 3,
      dineInPence: 7500,
    });
    const group = out.slice(out.indexOf("All branches"));
    expect(group).toContain("Dine-in: 3 · £75.00");
    expect(group).toContain("£30.00 should be in the till.");
    expect(group).toContain("Plus up to £75.00 if tables paid cash");
  });
});

describe("week-on-week change", () => {
  it("reads as a rise or a fall", () => {
    expect(changeLabel(110, 100)).toBe("+10%");
    expect(changeLabel(90, 100)).toBe("−10%");
  });

  it("says level rather than +0%", () => {
    expect(changeLabel(100, 100)).toBe("level");
  });

  it("refuses to turn a rise from zero into a percentage", () => {
    // "+∞%" or "+100%" after a closed week is a number nobody can act on.
    expect(changeLabel(50, 0)).toBe("new");
    expect(changeLabel(0, 0)).toBe("—");
  });
});

describe("which Monday a week starts on", () => {
  it("returns the same day when it is already Monday", () => {
    expect(mondayOnOrBefore("2026-12-21")).toBe("2026-12-21"); // a Monday
  });

  it("walks back from midweek", () => {
    expect(mondayOnOrBefore("2026-12-24")).toBe("2026-12-21"); // Thursday
  });

  it("treats Sunday as the end of its week, not the start", () => {
    // Sunday is day 0 in JS, which walks back 6 days rather than forward 1.
    expect(mondayOnOrBefore("2026-12-27")).toBe("2026-12-21");
  });
});

describe("Monday morning message", () => {
  const week: WeeklySummary = {
    thisWeek: {
      startISO: "2026-12-14",
      endISO: "2026-12-20",
      orders: 120,
      totalPence: 240000,
      cashOrders: 30,
      cashPence: 52000,
      byBranch: [
        { name: "Balham", orders: 80, totalPence: 160000 },
        { name: "Battersea", orders: 40, totalPence: 80000 },
      ],
    },
    lastWeek: {
      startISO: "2026-12-07",
      endISO: "2026-12-13",
      orders: 100,
      totalPence: 200000,
      cashOrders: 25,
      cashPence: 40000,
      byBranch: [
        { name: "Balham", orders: 70, totalPence: 150000 },
        { name: "Battersea", orders: 30, totalPence: 50000 },
      ],
    },
  };

  it("puts the change beside the figure it belongs to", () => {
    const out = renderWeeklySummary(week);
    expect(out).toContain("Orders: <b>120</b>  (+20%)");
    expect(out).toContain("Takings: <b>£2400.00</b>  (+20%)");
  });

  it("shows the week it is comparing against", () => {
    expect(renderWeeklySummary(week)).toContain("100 orders · £2000.00");
  });

  it("compares each branch against its own previous week", () => {
    const out = renderWeeklySummary(week);
    expect(out).toContain("Balham: 80 · <b>£1600.00</b>  (+7%)");
    expect(out).toContain("Battersea: 40 · <b>£800.00</b>  (+60%)");
  });

  it("flags a week with no orders at all", () => {
    const dead: WeeklySummary = {
      thisWeek: { ...week.thisWeek, orders: 0, totalPence: 0, cashOrders: 0, cashPence: 0, byBranch: [] },
      lastWeek: week.lastWeek,
    };
    expect(renderWeeklySummary(dead)).toContain("worth checking the ordering switch is on");
  });
});
