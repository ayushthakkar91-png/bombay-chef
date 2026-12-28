import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";

import { getUserClient } from "@/lib/supabase/clients";
import {
  type Role,
  type StaffGrant,
  roleAtLeast,
  topRank,
} from "./roles";
import { type Capability, holdsCapability, isCapability } from "./capabilities";

/**
 * Data Access Layer for admin auth (Next.js auth guide pattern). Centralises the
 * "who is this and what may they do" check so every admin page/action goes
 * through one audited path. Memoised per request with React `cache`.
 */

export type StaffContext = {
  userId: string;
  email: string | null;
  fullName: string | null;
  grants: StaffGrant[];
  /** Highest rank held, for coarse UI gating. */
  rank: number;
  /**
   * The sections this login has been ticked for.
   *
   * Empty means nobody has ever restricted this account, which keeps the
   * access its role always gave — see holdsCapability(). It does NOT mean
   * "no access".
   */
  capabilities: Capability[];
};

/**
 * Returns the staff context for the current session, or `null` if the visitor
 * is signed out OR signed in but holds no staff role. A bare customer therefore
 * cannot reach the admin panel even with a valid session.
 */
export const getStaffContext = cache(async (): Promise<StaffContext | null> => {
  const supabase = await getUserClient();
  if (!supabase) return null;

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  // Both at once. The name is only needed to greet somebody, and does not
  // decide whether they get in, so waiting for the roles to come back before
  // asking for it spent a whole round trip on nothing. Every one of these
  // leaves the building, and an admin page already makes several in a row
  // before it can render.
  const [{ data: roleRows }, { data: profile }, { data: permRows }] = await Promise.all([
    supabase.from("staff_roles").select("role, location_id").eq("profile_id", user.id),
    supabase.from("profiles").select("full_name").eq("id", user.id).maybeSingle(),
    // Own permissions, which RLS allows this session to read. Fetched beside
    // the roles rather than after them: every admin page needs both before it
    // can decide what to render, and a second round trip buys nothing.
    supabase.from("staff_permissions").select("capability").eq("profile_id", user.id),
  ]);

  if (!roleRows || roleRows.length === 0) return null; // authenticated, not staff

  const grants: StaffGrant[] = roleRows.map((r) => ({
    role: r.role as Role,
    locationId: (r.location_id as string | null) ?? null,
  }));

  // An unknown string in the column is dropped rather than trusted. A section
  // renamed in code would otherwise leave a row matching nothing, and a login
  // whose every row is stale would read as "restricted to nothing".
  const capabilities = (permRows ?? [])
    .map((r) => String(r.capability))
    .filter(isCapability);

  return {
    userId: user.id,
    email: user.email ?? null,
    fullName: profile?.full_name ?? null,
    grants,
    rank: topRank(grants),
    capabilities,
  };
});

/** Require a signed-in staff member; otherwise redirect to login. */
export async function requireStaff(): Promise<StaffContext> {
  const ctx = await getStaffContext();
  if (!ctx) redirect("/admin/login");
  return ctx;
}

/**
 * Require at least `min` (optionally at `locationId`). Redirects signed-out
 * users to login and under-privileged staff to the dashboard with a notice.
 * Use this in every mutating Server Action as the secure check — never rely on
 * hidden UI alone.
 */
export async function requireRole(
  min: Role,
  locationId?: string | null,
): Promise<StaffContext> {
  const ctx = await requireStaff();
  if (!roleAtLeast(ctx.grants, min, locationId)) {
    redirect("/admin?denied=1");
  }
  return ctx;
}

/** Non-redirecting check for conditional UI inside an already-guarded page. */
export function can(
  ctx: StaffContext,
  min: Role,
  locationId?: string | null,
): boolean {
  return roleAtLeast(ctx.grants, min, locationId);
}

/**
 * Does this login hold `capability`? Non-redirecting, for conditional UI.
 *
 * Separate from can(), which asks about rank. Both have to pass: a tick does
 * not grant seniority and seniority does not survive an untick.
 */
export function hasCapability(ctx: StaffContext, capability: Capability): boolean {
  return holdsCapability(ctx.capabilities, capability);
}

/**
 * Require a section, on top of whatever rank the page already demanded.
 *
 * Called in the page AND in the Server Actions behind it. Hiding a link is
 * not a permission check — the refund button was hidden for a week while the
 * action behind it stayed open to anyone who could craft the request.
 */
export async function requireCapability(capability: Capability): Promise<StaffContext> {
  const ctx = await requireStaff();
  if (!holdsCapability(ctx.capabilities, capability)) {
    redirect("/admin?denied=1");
  }
  return ctx;
}

/**
 * Both checks at once: senior enough, and ticked for the section.
 *
 * The common case in a page, where forgetting either half is the bug this
 * whole feature is meant to prevent.
 */
export async function requireAccess(
  min: Role,
  capability: Capability,
  locationId?: string | null,
): Promise<StaffContext> {
  const ctx = await requireRole(min, locationId);
  if (!holdsCapability(ctx.capabilities, capability)) {
    redirect("/admin?denied=1");
  }
  return ctx;
}
