import "server-only";

import { getServiceClient } from "@/lib/supabase/clients";
import type { DateOverride, DayHours } from "@/lib/ordering/hours";

/** An override as the admin screen needs it: the rule plus why it exists. */
export type AdminOverride = DateOverride & { note: string | null };

/**
 * A branch's online-ordering hours.
 *
 * Read uncached, like the pause switch: this decides whether an order is taken
 * at all, and a stale minute at closing time is an order the kitchen has gone
 * home from. It is one small indexed query against fourteen rows.
 *
 * An empty result means no hours are configured, and callers treat that as
 * "always open" — a branch whose hours were never set must not silently stop
 * trading.
 */
export async function getOrderingHours(locationId: string): Promise<DayHours[]> {
  const supabase = getServiceClient();
  if (!supabase) return [];

  const { data } = await supabase
    .from("location_ordering_hours")
    .select("weekday, fulfilment, opens_at, closes_at, is_open")
    .eq("location_id", locationId);

  return (data ?? []).map((r) => ({
    weekday: r.weekday as number,
    fulfilment: r.fulfilment as "collection" | "delivery",
    // Postgres hands back "17:30:00"; the rules only read hours and minutes.
    opensAt: String(r.opens_at).slice(0, 5),
    closesAt: String(r.closes_at).slice(0, 5),
    isOpen: r.is_open as boolean,
  }));
}

/** Hours for every branch at once, for the admin screen. */
export async function getAllOrderingHours(): Promise<Record<string, DayHours[]>> {
  const supabase = getServiceClient();
  if (!supabase) return {};

  const { data } = await supabase
    .from("location_ordering_hours")
    .select("location_id, weekday, fulfilment, opens_at, closes_at, is_open");

  const out: Record<string, DayHours[]> = {};
  for (const r of data ?? []) {
    const id = r.location_id as string;
    (out[id] ??= []).push({
      weekday: r.weekday as number,
      fulfilment: r.fulfilment as "collection" | "delivery",
      opensAt: String(r.opens_at).slice(0, 5),
      closesAt: String(r.closes_at).slice(0, 5),
      isOpen: r.is_open as boolean,
    });
  }
  return out;
}

/**
 * A branch's date overrides, from yesterday onwards.
 *
 * Read uncached for the same reason as the weekday hours: this decides whether
 * an order is taken at all. Past dates are left behind rather than deleted —
 * they are a record of what the branch did — but they are not fetched, so the
 * table growing year on year never slows the order page down.
 *
 * Yesterday is included, not today, because "today" here is a London date and
 * the server reads UTC: at 00:30 London in summer it is still yesterday in UTC,
 * and a window that started at today would drop the override mid-service.
 */
export async function getOrderingOverrides(locationId: string): Promise<DateOverride[]> {
  const supabase = getServiceClient();
  if (!supabase) return [];

  const from = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const { data } = await supabase
    .from("location_ordering_overrides")
    .select("on_date, fulfilment, opens_at, closes_at, is_open")
    .eq("location_id", locationId)
    .gte("on_date", from);

  return (data ?? []).map(toOverride);
}

/** Overrides for every branch at once, for the admin screen. */
export async function getAllOrderingOverrides(): Promise<Record<string, AdminOverride[]>> {
  const supabase = getServiceClient();
  if (!supabase) return {};

  const from = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const { data } = await supabase
    .from("location_ordering_overrides")
    .select("location_id, on_date, fulfilment, opens_at, closes_at, is_open, note")
    .gte("on_date", from)
    .order("on_date");

  const out: Record<string, AdminOverride[]> = {};
  for (const r of data ?? []) {
    const id = r.location_id as string;
    (out[id] ??= []).push({ ...toOverride(r), note: (r.note as string | null) ?? null });
  }
  return out;
}

function toOverride(r: Record<string, unknown>): DateOverride {
  return {
    // Postgres hands back "2026-12-25"; `date` has no time part to trim.
    dateISO: String(r.on_date).slice(0, 10),
    fulfilment: r.fulfilment as "collection" | "delivery",
    opensAt: String(r.opens_at).slice(0, 5),
    closesAt: String(r.closes_at).slice(0, 5),
    isOpen: r.is_open as boolean,
  };
}
