import type { Fulfilment } from "@/lib/ordering/constants";

/** The most a driver can be tipped on one order, in pence. */
export const MAX_TIP_PENCE = 5000;

/**
 * The driver tip, as a figure that is safe to charge — or null if it is not.
 *
 * The browser proposes the tip; this decides. It lives apart from the
 * checkout action so it can be tested directly: it is the one number in the
 * basket the customer types themselves, and it goes on a card.
 *
 * A collection order has no driver, so a tip on one is dropped rather than
 * refused. That combination means the customer chose a tip and then switched
 * to collection, and failing their checkout over it would be absurd.
 *
 * Anything else out of range is refused rather than quietly clamped.
 * Charging a different amount from the one on screen is worse than saying no.
 */
export function validateTip(
  raw: number | null | undefined,
  fulfilment: Fulfilment,
  subtotalPence: number,
): number | null {
  if (raw == null || raw === 0) return 0;
  if (fulfilment !== "delivery") return 0;
  if (!Number.isInteger(raw) || raw < 0) return null;
  if (raw > MAX_TIP_PENCE) return null;
  // A tip larger than the food it thanks somebody for delivering is a typo
  // far more often than it is generosity.
  if (raw > subtotalPence) return null;
  return raw;
}
