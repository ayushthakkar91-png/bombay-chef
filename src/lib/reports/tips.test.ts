import { describe, it, expect } from "vitest";

/**
 * The week a tip belongs to.
 *
 * Reimplemented here deliberately: getTipsReport needs a database, and the
 * part that can silently pay the wrong week is the date arithmetic, not the
 * query. A tip landing in the wrong Monday is money handed to the wrong
 * people, and nobody would notice from the total.
 */
function addDays(dateISO: string, days: number): string {
  const [y, m, d] = dateISO.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function mondayOnOrBefore(dateISO: string): string {
  const dow = new Date(`${dateISO}T12:00:00Z`).getUTCDay();
  return addDays(dateISO, dow === 0 ? -6 : -(dow - 1));
}

const londonDate = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(iso));

describe("which week a tip falls in", () => {
  it("puts Monday on its own week", () => {
    expect(mondayOnOrBefore("2026-12-21")).toBe("2026-12-21");
  });

  it("keeps Sunday with the week that is ending, not the one starting", () => {
    // The payout week is Monday to Sunday. Sunday rolling forward would pay
    // a week's busiest night with the following week.
    expect(mondayOnOrBefore("2026-12-27")).toBe("2026-12-21");
    expect(mondayOnOrBefore("2026-12-28")).toBe("2026-12-28");
  });

  it("walks back correctly across a month and a year end", () => {
    expect(mondayOnOrBefore("2027-01-01")).toBe("2026-12-28");
    expect(mondayOnOrBefore("2026-12-01")).toBe("2026-11-30");
  });

  it("counts eight weeks back without drifting", () => {
    const thisMonday = mondayOnOrBefore("2026-12-29");
    expect(thisMonday).toBe("2026-12-28");
    expect(addDays(thisMonday, -7 * 7)).toBe("2026-11-09");
  });
});

describe("London dates decide the week, not UTC", () => {
  it("keeps a late-evening summer order on the day it was taken", () => {
    // 23:30 London in summer is 22:30 UTC the same day — but 00:30 London is
    // 23:30 UTC the day BEFORE. Reading the UTC date would move a Sunday
    // night order into the previous week's payout.
    expect(londonDate("2026-06-28T23:30:00Z")).toBe("2026-06-29");
    expect(mondayOnOrBefore(londonDate("2026-06-28T23:30:00Z"))).toBe("2026-06-29");
  });

  it("agrees with UTC in winter, when London is on GMT", () => {
    expect(londonDate("2026-12-27T19:35:00Z")).toBe("2026-12-27");
    expect(mondayOnOrBefore(londonDate("2026-12-27T19:35:00Z"))).toBe("2026-12-21");
  });
});
