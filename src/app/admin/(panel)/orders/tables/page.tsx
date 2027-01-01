import { requireCapability, requireRole } from "@/lib/auth/dal";
import { scopedLocationIds, filterScoped } from "@/lib/auth/scope";
import { listLocations } from "@/lib/repositories/admin-locations";
import { getFloor } from "@/lib/repositories/dine-in-tabs";
import { PageHeader } from "@/components/admin/ui";
import { LocationSwitcher } from "@/components/admin/reservations/LocationSwitcher";
import { FloorMap } from "@/components/admin/orders/FloorMap";

/**
 * The waiter's home screen: every table in the branch, and what is on it.
 *
 * A second way in alongside /admin/orders/dine-in, not a replacement. That
 * pad is the fastest path for a table that orders once and pays; this is for
 * a table that eats across an evening and has to be added to, corrected and
 * closed. Both send the same order to the same kitchen.
 */
export default async function FloorPage({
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
        <PageHeader title="Tables" />
        <p className="text-sm text-body">No locations are assigned to your account yet.</p>
      </>
    );
  }
  const location = scoped.find((l) => l.slug === sp.loc || l.id === sp.loc) ?? scoped[0];
  // Re-checked at the resolved branch: the capability says "may take orders",
  // this says "may take them here".
  await requireRole("staff", location.id);

  const floor = await getFloor(location.id);

  return (
    <>
      <PageHeader
        title="Tables"
        actions={<LocationSwitcher locations={scoped} current={location.id} />}
      />
      {floor === null ? (
        <p role="alert" className="rounded-lg border border-brass/50 bg-brass/10 px-4 py-3 text-base text-[#6b5418]">
          The floor could not be loaded. Reload the page — this is the database, not the tables.
        </p>
      ) : (
        <FloorMap
          // Keyed on the branch. Switching branches only changes a search
          // param, so React would otherwise keep one branch's floor mounted
          // with the other branch's in-flight "opening" state on it.
          key={location.id}
          tables={floor.tables}
          tabsReadable={floor.tabsReadable}
          locationId={location.id}
          locationName={location.name}
        />
      )}
    </>
  );
}
