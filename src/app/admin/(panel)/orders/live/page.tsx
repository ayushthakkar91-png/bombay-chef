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

  // Recovery before listing: confirm any order Stripe says was paid but whose
  // webhook never landed, so the kitchen sees it; resend queued alerts afterwards.
  await reconcileRecentPending({ locationId: locId, limit: 10 });
  after(async () => { await dispatchAllNotifications(); });

  const [orders, failures] = await Promise.all([listLiveOrders(locId), listNotificationFailures(locId)]);

  return (
    <>
      <PageHeader
        title="Live orders"
        description="Paid orders currently in the kitchen. Updates automatically."
        actions={<LocationSwitcher locations={scoped} current={locId} />}
      />
      <OrdersNav current="live" locationId={locId} />
      <NotificationFailures failures={failures} locationId={locId} />
      <LiveOrders orders={orders} locationId={locId} />
    </>
  );
}
