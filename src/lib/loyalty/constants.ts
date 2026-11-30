/** Loyalty rules shared by service, account UI, and admin. */

export type Tier = "bronze" | "silver" | "gold" | "vip";

/** £1 spent = 1 point (earned on net food spend, excluding delivery). */
export function pointsForPence(pence: number): number {
  return Math.floor(Math.max(0, pence) / 100);
}

/**
 * Redemption: 1 point = 10p, so 10 points = £1 and 50 points = £5.
 * Points can be turned into money off from £5 upward, in whole pounds.
 */
export const PENCE_PER_POINT = 10;
export const MIN_REDEEM_PENCE = 500;

export function pointsToPence(points: number): number {
  return Math.max(0, Math.floor(points)) * PENCE_PER_POINT;
}

/** Points needed to cover an amount; rounds up so the customer never underpays. */
export function penceToPoints(pence: number): number {
  return Math.ceil(Math.max(0, pence) / PENCE_PER_POINT);
}

export const TIERS: { tier: Tier; minLifetime: number }[] = [
  { tier: "bronze", minLifetime: 0 },
  { tier: "silver", minLifetime: 500 },
  { tier: "gold", minLifetime: 2000 },
  { tier: "vip", minLifetime: 5000 },
];

export const TIER_LABEL: Record<Tier, string> = {
  bronze: "Bronze",
  silver: "Silver",
  gold: "Gold",
  vip: "VIP",
};

export function tierForLifetime(lifetime: number): Tier {
  let t: Tier = "bronze";
  for (const { tier, minLifetime } of TIERS) if (lifetime >= minLifetime) t = tier;
  return t;
}

export function tierRank(tier: Tier): number {
  return TIERS.findIndex((t) => t.tier === tier);
}

/** Points needed to reach the next tier (null if already top). */
export function nextTier(lifetime: number): { tier: Tier; needed: number } | null {
  for (const { tier, minLifetime } of TIERS) {
    if (lifetime < minLifetime) return { tier, needed: minLifetime - lifetime };
  }
  return null;
}

export const VOUCHER_EXPIRY_DAYS = 60;
export const BIRTHDAY_DISCOUNT_PERCENT = 10;
export const BIRTHDAY_EXPIRY_DAYS = 30;

/** New customers: 10% off their first order, valid 30 days from signing up. */
export const WELCOME_DISCOUNT_PERCENT = 10;
export const WELCOME_EXPIRY_DAYS = 30;
