import { requireCapability, requireRole } from "@/lib/auth/dal";
import { scopedLocationIds, filterScoped } from "@/lib/auth/scope";
import { listLocations } from "@/lib/repositories/admin-locations";
import { getOrderingMenu } from "@/lib/repositories/ordering-menu";
import { PageHeader } from "@/components/admin/ui";
import { LocationSwitcher } from "@/components/admin/reservations/LocationSwitcher";
import { DineInPad } from "@/components/admin/orders/DineInPad";

/**
 * The order pad a waiter carries on the floor.
 *
 * Separate from /admin/orders/new on purpose. That screen is a desk form for
 * a phone call — who is calling, where it goes, how they pay. On the floor
 * none of that exists: the guest is sitting at a table, the bill is settled
 * at the till afterwards, and the only facts are the table and the dishes.
 */
export default async function DineInPadPage({
  searchParams,
}: {
  searchParams: Promise<{ loc?: string }>;
}) {
  const ctx = await requireCapability("orders");
  const sp = await searchParams;
  const scoped = filterScoped(await listLocations(false), scopedLocationIds(ctx));
  if (scoped.length === 0) {
    return (
      <>
        <PageHeader title="Dine-in" />
        <p className="text-sm text-body">No locations are assigned to your account yet.</p>
      </>
    );
  }
  const location = scoped.find((l) => l.slug === sp.loc || l.id === sp.loc) ?? scoped[0];
  // Re-checked at the resolved branch: the capability says "may take orders",
  // this says "may take them here".
  await requireRole("staff", location.id);
  const menu = await getOrderingMenu(location.slug);

  if (!menu) {
    return (
      <>
        <PageHeader title="Dine-in" actions={<LocationSwitcher locations={scoped} current={location.id} />} />
        <p className="text-sm text-body">The menu for {location.name} could not be loaded.</p>
      </>
    );
  }

  return (
    // Keyed on the branch. Switching branches only changes a search param, so
    // React would otherwise keep the pad mounted and carry one branch's lines,
    // prices and idempotency key across to the other.
    <DineInPad
      key={location.id}
      location={{ id: location.id, slug: location.slug, name: location.name }}
      menu={menu}
      locations={scoped.map((l) => ({ id: l.id, slug: l.slug, name: l.name }))}
      takenBy={ctx.fullName ?? ctx.email ?? "staff"}
    />
  );
}
