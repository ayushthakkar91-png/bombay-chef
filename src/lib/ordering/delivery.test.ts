import { describe, it, expect } from "vitest";

import { pickNearestBranch } from "./delivery";

/**
 * Both branches, as the database has them: 3-mile radius each, and a furthest
 * band of 3 miles.
 *
 * The band limit travels with the branch rather than being passed in once:
 * since 0039 each branch owns its own delivery charges, so Balham's furthest
 * band must never decide how far Battersea will go.
 */
const BANDS = 3;
const balham = (miles: number, feePence: number) =>
  ({ slug: "balham", miles, feePence, withinBands: true, radiusMiles: 3, bandLimitMiles: BANDS });
const battersea = (miles: number, feePence: number) =>
  ({ slug: "battersea", miles, feePence, withinBands: true, radiusMiles: 3, bandLimitMiles: BANDS });

describe("choosing which kitchen cooks", () => {
  it("sends Tooting to Balham, not Battersea", () => {
    // SW17 7LT, measured: 1.13 miles from Balham, 2.40 from Battersea. Both
    // inside the radius, so both *could* take it — and the customer was being
    // sent to the far one, paying the £3.99 band instead of £1.99 and waiting
    // longer while the wrong kitchen cooked.
    const best = pickNearestBranch([battersea(2.4, 399), balham(1.13, 199)]);
    expect(best?.slug).toBe("balham");
  });

  it("does not care what order the branches arrive in", () => {
    // The old version effectively depended on this, which is why the bug was
    // invisible until a second branch existed.
    const a = pickNearestBranch([balham(1.13, 199), battersea(2.4, 399)]);
    const b = pickNearestBranch([battersea(2.4, 399), balham(1.13, 199)]);
    expect(a?.slug).toBe(b?.slug);
  });

  it("ignores a branch the postcode is outside the radius of", () => {
    const best = pickNearestBranch([balham(4.2, 399), battersea(2.9, 399)]);
    expect(best?.slug).toBe("battersea");
  });

  it("ignores a branch that is inside its radius but beyond every band", () => {
    // A branch may be configured to reach 5 miles while its bands stop at 3.
    // Outside every band means "we do not deliver that far", not "free".
    const far = { slug: "far", miles: 4.5, feePence: 0, withinBands: false, radiusMiles: 5, bandLimitMiles: BANDS };
    expect(pickNearestBranch([far])).toBeNull();
  });

  it("prefers the cheaper delivery when two are the same distance", () => {
    const best = pickNearestBranch([{ ...battersea(2, 399) }, { ...balham(2, 199) }]);
    expect(best?.slug).toBe("balham");
  });

  it("returns nothing when no branch can reach the postcode", () => {
    expect(pickNearestBranch([balham(6, 399), battersea(7, 399)])).toBeNull();
  });

  it("falls back to a branch's own radius when it has no bands configured", () => {
    // listDeliveryTiers() returning empty for this branch must not block its
    // deliveries — it keeps the per-mile rule and its own radius.
    const best = pickNearestBranch([{ ...balham(2.5, 250), bandLimitMiles: null }]);
    expect(best?.slug).toBe("balham");
  });

  /* ---- per-branch bands (0039) ---------------------------------------- */

  it("judges each branch against its own bands, not a shared one", () => {
    // Balham reaches 3 miles, Battersea only 1.5. A postcode 2 miles from each
    // is inside Balham's bands and outside Battersea's, so Balham takes it even
    // though a shared 3-mile limit would have let Battersea qualify too.
    const near = { slug: "battersea", miles: 2, feePence: 199, withinBands: false, radiusMiles: 3, bandLimitMiles: 1.5 };
    const far = { slug: "balham", miles: 2.2, feePence: 199, withinBands: true, radiusMiles: 3, bandLimitMiles: 3 };
    expect(pickNearestBranch([near, far])?.slug).toBe("balham");
  });

  it("does not let one branch's furthest band shorten another's reach", () => {
    // Battersea's bands stop at 1 mile. That used to cap every branch, so a
    // 2.5-mile delivery Balham was happy to make got refused outright.
    const battersea1mi = { slug: "battersea", miles: 0.5, feePence: 0, withinBands: false, radiusMiles: 3, bandLimitMiles: 1 };
    const balham3mi = { slug: "balham", miles: 2.5, feePence: 399, withinBands: true, radiusMiles: 3, bandLimitMiles: 3 };
    expect(pickNearestBranch([battersea1mi, balham3mi])?.slug).toBe("balham");
  });
});
