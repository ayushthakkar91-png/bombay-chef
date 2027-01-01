import Link from "next/link";

import { requireCapability, requireRole } from "@/lib/auth/dal";
import { scopedLocationIds, filterScoped } from "@/lib/auth/scope";
import { listLocations } from "@/lib/repositories/admin-locations";
import { getOrderingMenu } from "@/lib/repositories/ordering-menu";
import { getTab } from "@/lib/repositories/dine-in-tabs";
import { PageHeader } from "@/components/admin/ui";
import { TableTab } from "@/components/admin/orders/TableTab";

/**
 * One table's tab.
 *
 * The branch comes from the tab itself, not from `?loc=`: the tab knows
 * which room it is in, and trusting a query string here would let a waiter
 * scoped to Balham open a Tooting table by editing the URL.
 */
export default async function TabPage({ params }: { params: Promise<{ tabId: string }> }) {
  const ctx = await requireCapability("orders");
  const { tabId } = await params;

  const tab = await getTab(tabId);
  if (!tab) {
    return (
      <>
        <PageHeader title="Table" />
        <p className="text-base text-body">That table is closed, or its tab no longer exists.</p>
        <Link href="/admin/orders/tables" className="mt-4 inline-block text-base font-medium text-text underline underline-offset-4">
          Back to the floor
        </Link>
      </>
    );
  }

  const scoped = filterScoped(await listLocations(false), scopedLocationIds(ctx));
  const location = scoped.find((l) => l.id === tab.locationId);
  if (!location) {
    return (
      <>
        <PageHeader title="Table" />
        <p className="text-base text-body">That table is in a branch your account does not cover.</p>
      </>
    );
  }
  await requireRole("staff", location.id);

  const menu = await getOrderingMenu(location.slug);
  if (!menu) {
    return (
      <>
        <PageHeader title={tab.tableName} />
        <p className="text-base text-body">The menu for {location.name} could not be loaded.</p>
      </>
    );
  }

  return (
    <TableTab
      tab={tab}
      menu={menu}
      location={{ id: location.id, slug: location.slug, name: location.name }}
      takenBy={ctx.fullName ?? ctx.email ?? "staff"}
    />
  );
}
