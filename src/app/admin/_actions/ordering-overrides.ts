"use server";

import { revalidatePath } from "next/cache";

import { getServiceClient } from "@/lib/supabase/clients";
import { requireRole, requireCapability } from "@/lib/auth/dal";
import { minutesOfDay } from "@/lib/ordering/hours";
import { type ActionState, fail, ok } from "@/lib/admin/validation";

const FULFILMENTS = ["collection", "delivery"] as const;
const LABEL = { collection: "Collection", delivery: "Delivery" } as const;

/** A plain `yyyy-mm-dd`, and a real date rather than the 31st of February. */
function validDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * Add or replace one branch's hours for one date.
 *
 * Both fulfilments are submitted together for that date, so a day is never
 * half-overridden: the collection counter and the delivery drivers each get an
 * explicit answer, rather than one inheriting Christmas Day and the other
 * inheriting an ordinary Friday.
 *
 * Saving the same branch and date again replaces it, which is what "change
 * Christmas to 4pm" should do.
 */
export async function saveOrderingOverride(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireCapability("locations");
  await requireRole("restaurant_manager");

  const locationId = String(form.get("locationId") ?? "").trim();
  if (!locationId) return fail("Which branch?");

  const onDate = String(form.get("onDate") ?? "").trim();
  if (!validDate(onDate)) return fail("Pick a date.");

  const note = String(form.get("note") ?? "").trim().slice(0, 120) || null;

  const rows: {
    location_id: string;
    on_date: string;
    fulfilment: string;
    opens_at: string;
    closes_at: string;
    is_open: boolean;
    note: string | null;
  }[] = [];

  for (const fulfilment of FULFILMENTS) {
    const open = String(form.get(`${fulfilment}-opens`) ?? "").trim();
    const close = String(form.get(`${fulfilment}-closes`) ?? "").trim();
    const isOpen = form.get(`${fulfilment}-open`) === "on";

    const openMins = minutesOfDay(open);
    const closeMins = minutesOfDay(close);
    // Times are kept even for a closed day: the column is NOT NULL, and
    // reopening is then a checkbox rather than typing the hours again.
    if (openMins == null || closeMins == null) {
      return fail(`${LABEL[fulfilment]}: enter both times as HH:MM.`);
    }
    if (closeMins <= openMins) {
      return fail(
        `${LABEL[fulfilment]}: closing (${close}) must be after opening (${open}). We don't trade past midnight.`,
      );
    }

    rows.push({
      location_id: locationId,
      on_date: onDate,
      fulfilment,
      opens_at: open,
      closes_at: close,
      is_open: isOpen,
      note,
    });
  }

  const supabase = getServiceClient();
  if (!supabase) return fail("Can't reach the database.");

  const { error } = await supabase
    .from("location_ordering_overrides")
    .upsert(rows, { onConflict: "location_id,on_date,fulfilment" });
  if (error) return fail(`Couldn't save: ${error.message}`);

  revalidateOrdering();
  return ok(`Hours saved for ${onDate}.`);
}

/**
 * Drop a date override, so that date goes back to its ordinary weekday hours.
 *
 * Scoped to the one branch. An earlier feature deleted across every branch
 * because the location was left out of the `where`, and this is the same
 * shape of query.
 */
export async function deleteOrderingOverride(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireCapability("locations");
  await requireRole("restaurant_manager");

  const locationId = String(form.get("locationId") ?? "").trim();
  const onDate = String(form.get("onDate") ?? "").trim();
  if (!locationId || !validDate(onDate)) return fail("Which date, at which branch?");

  const supabase = getServiceClient();
  if (!supabase) return fail("Can't reach the database.");

  const { error } = await supabase
    .from("location_ordering_overrides")
    .delete()
    .eq("location_id", locationId)
    .eq("on_date", onDate);
  if (error) return fail(`Couldn't remove: ${error.message}`);

  revalidateOrdering();
  return ok(`${onDate} is back to its usual hours.`);
}

/** Every page whose answer depends on when a branch is open. */
function revalidateOrdering(): void {
  revalidatePath("/admin/locations");
  revalidatePath("/order/menu");
  revalidatePath("/order/checkout");
}
