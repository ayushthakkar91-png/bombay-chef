import "server-only";

import { getServiceClient } from "@/lib/supabase/clients";

/** One distance band: everything up to and including `maxMiles` costs `feePence`. */
export type DeliveryTier = { maxMiles: number; feePence: number };

const toTier = (t: Record<string, unknown>): DeliveryTier => ({
  maxMiles: Number(t.max_miles),
  feePence: Number(t.fee_pence),
});
const usable = (t: DeliveryTier) => Number.isFinite(t.maxMiles) && Number.isFinite(t.feePence);

/**
 * One branch's delivery bands, cheapest distance first (see migration 0039 —
 * these used to be shared by every branch).
 *
 * An empty list means this branch has none configured, and callers fall back to
 * the per-mile rule. That is deliberate: a branch whose bands have not been set,
 * or a database where 0039 has not run yet, keeps taking deliveries rather than
 * refusing them.
 */
export async function listDeliveryTiers(locationId: string): Promise<DeliveryTier[]> {
  const supabase = getServiceClient();
  if (!supabase || !locationId) return [];
  const { data, error } = await supabase
    .from("delivery_tiers")
    .select("max_miles, fee_pence")
    .eq("location_id", locationId)
    .order("max_miles", { ascending: true });
  if (error || !data) return [];
  return data.map(toTier).filter(usable);
}

/**
 * Bands for several branches at once, keyed by location id.
 *
 * The branch picker compares every candidate branch against its own bands, and
 * doing that one query per branch would be a round trip each. Branches with no
 * bands are absent from the map; callers should read a missing key as [].
 */
export async function listDeliveryTiersFor(locationIds: string[]): Promise<Map<string, DeliveryTier[]>> {
  const out = new Map<string, DeliveryTier[]>();
  const supabase = getServiceClient();
  const ids = [...new Set(locationIds.filter(Boolean))];
  if (!supabase || ids.length === 0) return out;

  const { data, error } = await supabase
    .from("delivery_tiers")
    .select("location_id, max_miles, fee_pence")
    .in("location_id", ids)
    .order("max_miles", { ascending: true });
  if (error || !data) return out;

  for (const row of data) {
    const id = row.location_id as string;
    const tier = toTier(row);
    if (!usable(tier)) continue;
    const list = out.get(id);
    if (list) list.push(tier);
    else out.set(id, [tier]);
  }
  return out;
}

/**
 * Fee for a distance, or null when it falls outside every band — which means
 * "we do not deliver that far", not "free".
 *
 * Bands are inclusive upper bounds, so with 1 / 2 / 3 mile bands exactly 1.0
 * miles pays the 1-mile price, and 1.01 miles pays the 2-mile price.
 */
export function feeForMiles(miles: number, tiers: DeliveryTier[]): number | null {
  if (!tiers.length) return null;
  const m = Number.isFinite(miles) && miles > 0 ? miles : 0;
  for (const t of tiers) if (m <= t.maxMiles) return t.feePence;
  return null;
}

/** The furthest we deliver under the current bands, or null when none are set. */
export function maxDeliveryMiles(tiers: DeliveryTier[]): number | null {
  return tiers.length ? Math.max(...tiers.map((t) => t.maxMiles)) : null;
}

/**
 * Does this order qualify for free delivery?
 *
 * A threshold of 0 means "no threshold", not "free on everything". The check
 * used to be `!= null`, so a 0 typed into the admin box — the obvious way to
 * say "turn this off" — would have given away every single delivery, with
 * nothing on screen to say so. Nobody would notice until the month's figures.
 *
 * Pulled out of priceCart so this rule can be tested without a database.
 */
export function freeDeliveryApplies(subtotalPence: number, thresholdPence: number | null): boolean {
  if (thresholdPence == null || thresholdPence <= 0) return false;
  return subtotalPence >= thresholdPence;
}
