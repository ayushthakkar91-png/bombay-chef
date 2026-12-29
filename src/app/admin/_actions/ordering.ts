"use server";

import { revalidatePath } from "next/cache";

import { getServiceClient } from "@/lib/supabase/clients";
import { getStaffContext, hasCapability } from "@/lib/auth/dal";
import { roleAtLeast } from "@/lib/auth/roles";

/**
 * Pause / resume online ordering for a location, with an optional customer-facing
 * message. Any staff member at that location can flip it (short-staffed → pause).
 * Written with the service client after an explicit staff-for-location check.
 */
export async function setAcceptingOrders(
  locationId: string,
  accepting: boolean,
  message: string | null,
): Promise<{ ok: boolean; error?: string }> {
  const ctx = await getStaffContext();
  if (!ctx || !roleAtLeast(ctx.grants, "staff", locationId)) return { ok: false, error: "Not allowed." };
  // The pause switch lives on the Locations screen, so it follows that tick.
  // Returned rather than redirected: this is called from a toggle, which
  // shows the message in place.
  if (!hasCapability(ctx, "locations")) return { ok: false, error: "You do not have access to this." };

  const supabase = getServiceClient();
  if (!supabase) return { ok: false, error: "Unavailable." };

  const { error } = await supabase
    .from("locations")
    .update({ accepting_orders: accepting, ordering_pause_message: message?.trim() || null })
    .eq("id", locationId);
  if (error) return { ok: false, error: "Couldn't save — please try again." };

  revalidatePath("/admin/orders");
  return { ok: true };
}

/**
 * Turn automatic acceptance on or off for a branch.
 *
 * Requires a manager rather than any staff member: it changes what happens
 * to every future order at the branch, not just the shift in progress.
 *
 * The column arrives with migration 0038. If that has not been run the
 * update fails, and the message says exactly that instead of "couldn't
 * save", because the fix is a migration and not a retry.
 */
export async function setAutoAcceptOrders(
  locationId: string,
  autoAccept: boolean,
): Promise<{ ok: boolean; error?: string }> {
  const ctx = await getStaffContext();
  if (!ctx || !roleAtLeast(ctx.grants, "location_manager", locationId)) {
    return { ok: false, error: "Only a manager can change this." };
  }
  // Auto-accept sits on the live orders screen, so it follows that tick.
  if (!hasCapability(ctx, "orders")) return { ok: false, error: "You do not have access to this." };

  const supabase = getServiceClient();
  if (!supabase) return { ok: false, error: "Unavailable." };

  const { error } = await supabase
    .from("locations")
    .update({ auto_accept_orders: autoAccept })
    .eq("id", locationId);
  if (error) {
    const missingColumn = /auto_accept_orders/.test(error.message);
    return {
      ok: false,
      error: missingColumn
        ? "Not set up yet — run migration 0038_auto_accept_orders.sql in Supabase."
        : "Couldn't save — please try again.",
    };
  }

  revalidatePath("/admin/orders");
  revalidatePath("/admin/orders/live");
  return { ok: true };
}
