import { after } from "next/server";

import { requireStaff } from "@/lib/auth/dal";
import { scopedLocationIds, filterScoped } from "@/lib/auth/scope";
import { listLocations } from "@/lib/repositories/admin-locations";
import { listLiveOrders, listNotificationFailures } from "@/lib/repositories/orders";
import { dispatchAllNotifications, reconcileRecentPending } from "@/lib/ordering/reconcile";
import { PageHeader } from "@/components/admin/ui";
import { LocationSwitcher } from "@/components/admin/reservations/LocationSwitcher";
import { LiveOrders } from "@/components/admin/orders/LiveOrders";
import { NotificationFailures } from "@/components/admin/orders/NotificationFailures";
import { OrdersNav } from "@/components/admin/orders/OrdersNav";
import { AutoAcceptToggle } from "@/components/admin/orders/AutoAcceptToggle";
import { getAutoAccept } from "@/lib/repositories/ordering-status";
import { ROLE_RANK, rankAt } from "@/lib/auth/roles";

export default async function LiveOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ loc?: string }>;
}) {
  const ctx = await requireStaff();
  const sp = await searchParams;
  const scoped = filterScoped(await listLocations(false), scopedLocationIds(ctx));
  if (scoped.length === 0) {
    return (<><PageHeader title="Live orders" /><p className="text-sm text-body">No locations are assigned to your account yet.</p></>);
  }
  const locId = scoped.find((l) => (l.slug === sp.loc || l.id === sp.loc))?.id ?? scoped[0].id;

  // Recovery runs after the response, not before it.
  //
  // This used to be awaited here, so opening Live orders meant waiting on one
  // Stripe round trip per order stuck at pending payment — three of them most
  // days, in sequence, before a single row rendered. The five-minute reconcile
  // cron is now the recovery path; this stays as a belt-and-braces catch for
  // an order that got stuck in the last few minutes, and costs the page
  // nothing because nobody is waiting on it.
  after(async () => {
    await reconcileRecentPending({ locationId: locId, limit: 10 });
    await dispatchAllNotifications();
  });

  const [orders, failures, autoAccept] = await Promise.all([
    listLiveOrders(locId),
    listNotificationFailures(locId),
    getAutoAccept(locId),
  ]);
  const canManage = rankAt(ctx.grants, locId) >= ROLE_RANK.location_manager;

  return (
    <>
      <PageHeader
        title="Live orders"
        description="Paid orders currently in the kitchen. Updates automatically."
        actions={<LocationSwitcher locations={scoped} current={locId} />}
      />
      <OrdersNav current="live" locationId={locId} />
      <AutoAcceptToggle locationId={locId} initialAutoAccept={autoAccept} canManage={canManage} />
      <NotificationFailures failures={failures} locationId={locId} />
      <LiveOrders orders={orders} locationId={locId} />
    </>
  );
}
