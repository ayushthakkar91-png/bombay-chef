import "server-only";

import { cache } from "react";

import { getUserClient } from "@/lib/supabase/clients";

/** Read-side repository for locations + per-location menu availability. */

export type AdminLocation = {
  id: string;
  slug: string;
  name: string;
  address: string;
  phone: string | null;
  hours: string | null;
  atmosphere: string | null;
  imageUrl: string | null;
  isActive: boolean;
  sortOrder: number;
  // Ordering / delivery config
  collectionEnabled: boolean;
  /** Takes table reservations. Off hides the Reservations section from its staff. */
  reservationsEnabled: boolean;
  deliveryEnabled: boolean;
  deliveryFeePence: number;
  freeDeliveryOverPence: number | null;
  minOrderPence: number;
  deliveryRadiusMiles: number | null;
  latitude: number | null;
  longitude: number | null;
  prepTimeMin: number;
  deliveryTimeMin: number;
};

export type AvailabilityCell = {
  isAvailable: boolean;
  pricePenceOverride: number | null;
};

/** Matrix of item availability across locations for the availability screen. */
export type AvailabilityMatrix = {
  locations: { id: string; name: string }[];
  items: { id: string; name: string; categoryTitle: string }[];
  /** key `${itemId}:${locationId}` → cell (absent ⇒ uses item default). */
  cells: Record<string, AvailabilityCell>;
};

/**
 * Memoised for the length of one request.
 *
 * The admin layout calls this to build the branch switcher and then almost
 * every page calls it again to scope itself, which was two round trips per
 * screen for an answer that cannot change mid-render. React's cache() keys
 * on the argument, so the two callers share one query.
 */
export const listLocations = cache(async (includeInactive = true): Promise<AdminLocation[]> => {
  const supabase = await getUserClient();
  if (!supabase) return [];
  let query = supabase
    .from("locations")
    .select(
      "id, slug, name, address, phone, hours, atmosphere, image_url, is_active, sort_order, collection_enabled, delivery_enabled, delivery_fee_pence, free_delivery_over_pence, min_order_pence, delivery_radius_miles, latitude, longitude, prep_time_min, delivery_time_min",
    )
    .order("sort_order", { ascending: true });
  if (!includeInactive) query = query.eq("is_active", true);
  const { data, error } = await query;
  if (error || !data) return [];

  // reservations_enabled arrived in migration 0037. Every admin page calls
  // listLocations, so it is fetched separately and allowed to fail: until the
  // migration is run every branch simply reads as taking reservations, and
  // nothing else is affected. (The till lesson of 23 Nov, applied here.)
  const reservations = new Map<string, boolean>();
  const extra = await supabase.from("locations").select("id, reservations_enabled").in("id", data.map((l) => l.id as string));
  if (!extra.error) for (const r of extra.data ?? []) reservations.set(r.id as string, (r.reservations_enabled as boolean) ?? true);

  return data.map((l) => ({
    reservationsEnabled: reservations.get(l.id as string) ?? true,
    id: l.id as string,
    slug: l.slug as string,
    name: l.name as string,
    address: l.address as string,
    phone: (l.phone as string | null) ?? null,
    hours: (l.hours as string | null) ?? null,
    atmosphere: (l.atmosphere as string | null) ?? null,
    imageUrl: (l.image_url as string | null) ?? null,
    isActive: (l.is_active as boolean) ?? true,
    sortOrder: (l.sort_order as number) ?? 0,
    collectionEnabled: (l.collection_enabled as boolean) ?? true,
    deliveryEnabled: (l.delivery_enabled as boolean) ?? true,
    deliveryFeePence: (l.delivery_fee_pence as number) ?? 0,
    freeDeliveryOverPence: (l.free_delivery_over_pence as number | null) ?? null,
    minOrderPence: (l.min_order_pence as number) ?? 0,
    deliveryRadiusMiles: (l.delivery_radius_miles as number | null) ?? null,
    latitude: (l.latitude as number | null) ?? null,
    longitude: (l.longitude as number | null) ?? null,
    prepTimeMin: (l.prep_time_min as number) ?? 30,
    deliveryTimeMin: (l.delivery_time_min as number) ?? 45,
  }));
});

export async function getLocation(id: string): Promise<AdminLocation | null> {
  const list = await listLocations(true);
  return list.find((l) => l.id === id) ?? null;
}

export async function getAvailabilityMatrix(): Promise<AvailabilityMatrix> {
  const supabase = await getUserClient();
  const empty: AvailabilityMatrix = { locations: [], items: [], cells: {} };
  if (!supabase) return empty;

  const [{ data: locs }, { data: items }, { data: overrides }] = await Promise.all([
    supabase
      .from("locations")
      .select("id, name")
      .eq("is_active", true)
      .order("sort_order"),
    supabase
      .from("menu_items")
      .select("id, name, sort_order, menu_categories(title)")
      .order("category_id")
      .order("sort_order"),
    supabase
      .from("location_menu_items")
      .select("location_id, item_id, is_available, price_pence_override"),
  ]);

  const cells: Record<string, AvailabilityCell> = {};
  for (const o of overrides ?? []) {
    cells[`${o.item_id as string}:${o.location_id as string}`] = {
      isAvailable: (o.is_available as boolean) ?? true,
      pricePenceOverride: (o.price_pence_override as number | null) ?? null,
    };
  }

  return {
    locations: (locs ?? []).map((l) => ({ id: l.id as string, name: l.name as string })),
    items: (items ?? []).map((i) => {
      // Supabase types a to-one embed as an array; normalise to a single row.
      const embed = i.menu_categories as unknown as { title: string } | { title: string }[] | null;
      const cat = Array.isArray(embed) ? embed[0] : embed;
      return {
        id: i.id as string,
        name: i.name as string,
        categoryTitle: cat?.title ?? "—",
      };
    }),
    cells,
  };
}
