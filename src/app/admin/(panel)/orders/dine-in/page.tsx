import { requireCapability, requireRole } from "@/lib/auth/dal";
import { scopedLocationIds, filterScoped } from "@/lib/auth/scope";
import { listLocations } from "@/lib/repositories/admin-locations";
import { getOrderingMenu } from "@/lib/repositories/ordering-menu";
import { getFloor } from "@/lib/repositories/dine-in-tabs";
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
  // The branch’s own tables, so the pad offers names the kitchen knows
  // instead of asking a waiter to type a number. getFloor rather than a
  // bare table list because both screens must show the same names in the
  // same order, and one reader is how they stay that way.
  const [menu, floor] = await Promise.all([getOrderingMenu(location.slug), getFloor(location.id)]);

  if (!menu) {
    return (
      <>
        <PageHeader title="Dine-in" actions={<LocationSwitcher locations={scoped} current={location.id} />} />
        <p className="text-sm text-body">The menu for {location.name} could not be loaded.</p>
      </>
    );
  }

  if (floor === null) {
    // Not the same as a branch with no tables, and saying so matters: this
    // pad worked before tabs existed, and a waiter told "no tables set up"
    // mid-service would go looking in the wrong place entirely.
    return (
      <>
        <PageHeader title="Dine-in" actions={<LocationSwitcher locations={scoped} current={location.id} />} />
        <p role="alert" className="rounded-lg border border-brass/50 bg-brass/10 px-4 py-3 text-base text-[#6b5418]">
          {location.name}’s tables could not be read just now. Reload the page — they are still set up.
        </p>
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
      tables={floor.tables}
      locations={scoped.map((l) => ({ id: l.id, slug: l.slug, name: l.name }))}
      takenBy={ctx.fullName ?? ctx.email ?? "staff"}
    />
  );
}
