import { describe, it, expect } from "vitest";

import {
  CAPABILITIES,
  CAPABILITY_HINT,
  CAPABILITY_LABEL,
  capabilityForPath,
  holdsCapability,
  isCapability,
} from "./capabilities";

describe("capabilityForPath", () => {
  it("maps a section and everything beneath it", () => {
    expect(capabilityForPath("/admin/marketing")).toBe("marketing");
    expect(capabilityForPath("/admin/marketing/campaigns")).toBe("marketing");
    expect(capabilityForPath("/admin/marketing/segments/new")).toBe("marketing");
  });

  it("folds the sections that belong together", () => {
    // Messaging is marketing's other half; insights is reports'.
    expect(capabilityForPath("/admin/messaging/templates")).toBe("marketing");
    expect(capabilityForPath("/admin/insights/customers")).toBe("reports");
    expect(capabilityForPath("/admin/giftcards")).toBe("customers");
  });

  it("keeps reports off the customers tick", () => {
    // The whole point: campaigns must not drag takings along with them.
    expect(capabilityForPath("/admin/reports/sales")).toBe("reports");
    expect(capabilityForPath("/admin/reports/sales")).not.toBe("marketing");
  });

  it("leaves the landing pages open to everyone", () => {
    // A login that can open nothing would have nowhere to be sent.
    expect(capabilityForPath("/admin")).toBeNull();
    expect(capabilityForPath("/admin/operations")).toBeNull();
  });

  it("does not let a prefix match a different section", () => {
    expect(capabilityForPath("/admin/ordering-something")).toBeNull();
  });
});

describe("holdsCapability", () => {
  it("treats an empty set as unrestricted, not as locked out", () => {
    // Every account that existed before this feature is in this state.
    for (const c of CAPABILITIES) expect(holdsCapability([], c)).toBe(true);
  });

  it("allows only what is ticked once anything is", () => {
    expect(holdsCapability(["marketing"], "marketing")).toBe(true);
    expect(holdsCapability(["marketing"], "reports")).toBe(false);
  });

  it("gives the five sections asked for and withholds the money", () => {
    const ticks = ["orders", "activity", "marketing", "reservations", "locations"] as const;
    for (const c of ticks) expect(holdsCapability([...ticks], c)).toBe(true);
    expect(holdsCapability([...ticks], "reports")).toBe(false);
    expect(holdsCapability([...ticks], "customers")).toBe(false);
    expect(holdsCapability([...ticks], "staff")).toBe(false);
  });
});

describe("isCapability", () => {
  it("rejects anything not on the list", () => {
    expect(isCapability("marketing")).toBe(true);
    expect(isCapability("super_admin")).toBe(false);
    expect(isCapability("")).toBe(false);
  });
});

describe("the list itself", () => {
  it("labels and explains every capability", () => {
    for (const c of CAPABILITIES) {
      expect(CAPABILITY_LABEL[c]?.length ?? 0).toBeGreaterThan(0);
      expect(CAPABILITY_HINT[c]?.length ?? 0).toBeGreaterThan(0);
    }
  });
});
