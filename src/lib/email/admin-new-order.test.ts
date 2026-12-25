import { describe, it, expect } from "vitest";

import { renderTemplate } from "./templates";

const BASE = {
  code: "26472E67",
  fulfilment: "delivery",
  locationName: "Battersea",
  totalLabel: "£21.63",
  guestName: "Zoe Thompson",
  placedLabel: "Fri 25 Dec, 11:52",
};

describe("admin_new_order — the two times", () => {
  it("names the slot in the subject and the body when the order is scheduled", () => {
    const m = renderTemplate("admin_new_order", { ...BASE, scheduledLabel: "Fri 25 Dec, 15:00" });
    expect(m.subject).toContain("for Fri 25 Dec, 15:00");
    expect(m.html).toContain("Fri 25 Dec, 15:00");
    expect(m.html).toContain("Fri 25 Dec, 11:52");
    expect(m.text).toContain("Wanted for: Fri 25 Dec, 15:00");
    expect(m.text).toContain("Placed: Fri 25 Dec, 11:52");
  });

  it("says as soon as possible when there is no slot, and leaves the subject clean", () => {
    const m = renderTemplate("admin_new_order", BASE);
    expect(m.subject).not.toContain("for ");
    expect(m.html).toContain("As soon as possible");
    expect(m.text).toContain("Wanted: as soon as possible");
  });

  it("still leads with the cash warning, which outranks the times", () => {
    const m = renderTemplate("admin_new_order", { ...BASE, isCash: true, scheduledLabel: "Fri 25 Dec, 15:00" });
    expect(m.subject).toContain("CASH");
    expect(m.text).toContain("Collect £21.63");
    expect(m.text).toContain("Wanted for: Fri 25 Dec, 15:00");
  });
});
