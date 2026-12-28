import type { Metadata } from "next";

import { requireStaff } from "@/lib/auth/dal";
import { ROLE_RANK, ROLES, rankAt, type Role } from "@/lib/auth/roles";
import { scopedLocationIds, filterScoped } from "@/lib/auth/scope";
import { listLocations } from "@/lib/repositories/admin-locations";
import { AdminShell } from "@/components/admin/AdminShell";

export const metadata: Metadata = {
  title: "Admin · Bombay Bicycle Chef",
  robots: { index: false, follow: false },
};

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  // Both at once. The branch list does not depend on who is signed in —
  // only the filtering below does — so waiting for one before starting the
  // other spent a whole round trip for nothing.
  const [ctx, allLocations] = await Promise.all([requireStaff(), listLocations(false)]);

  // Highest-ranked role held, for the top-bar badge + coarse nav gating.
  const topRole: Role = ROLES.reduce(
    (best, r) =>
      ctx.grants.some((g) => g.role === r) && ROLE_RANK[r] > ROLE_RANK[best] ? r : best,
    "staff" as Role,
  );

  const locations = filterScoped(allLocations, scopedLocationIds(ctx)).map((l) => ({ id: l.id, slug: l.slug, name: l.name, reservationsEnabled: l.reservationsEnabled }));

  // The rank this login holds ACROSS the business, not at its best branch.
  // Reports, menu editing, locations and staff require an org-wide grant;
  // a "restaurant manager at Battersea" has rank 3 there and rank 0 here.
  // Gating those links on the branch rank showed them and then refused them.
  const orgRank = rankAt(ctx.grants, null);

  return (
    <AdminShell user={{ name: ctx.fullName, email: ctx.email }} rank={ctx.rank} orgRank={orgRank} topRole={topRole} locations={locations} capabilities={ctx.capabilities}>
      {children}
    </AdminShell>
  );
}
