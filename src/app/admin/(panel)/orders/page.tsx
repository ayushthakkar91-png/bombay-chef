import Link from "next/link";
import { after } from "next/server";
import { ArrowRight, ChefHat, ListOrdered, PhoneCall, Printer } from "lucide-react";

import { requireStaff } from "@/lib/auth/dal";
import { scopedLocationIds, filterScoped } from "@/lib/auth/scope";
import { listLocations } from "@/lib/repositories/admin-locations";
import { listLiveOrders } from "@/lib/repositories/orders";
import { getOrderingStatusById } from "@/lib/repositories/ordering-status";
import { dispatchAllNotifications, reconcileRecentPending } from "@/lib/ordering/reconcile";
import { PageHeader, Stat } from "@/components/admin/ui";
import { LocationSwitcher } from "@/components/admin/reservations/LocationSwitcher";
import { OrderingToggle } from "@/components/admin/orders/OrderingToggle";

const DESTINATIONS = [
  { href: "/admin/orders/new", label: "New order", description: "Take an order over the phone", icon: PhoneCall },
  { href: "/admin/orders/live", label: "Live orders", description: "Work the kitchen queue", icon: ChefHat },
  { href: "/admin/orders/history", label: "Order history", description: "Search, filter, refunds and totals", icon: ListOrdered },
  { href: "/admin/orders/print", label: "Kitchen printer", description: "Check the till printer", icon: Printer },
] as const;

export default async function OrdersOverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ loc?: string }>;
}) {
  const ctx = await requireStaff();
  const sp = await searchParams;
  const scoped = filterScoped(await listLocations(false), scopedLocationIds(ctx));
  if (scoped.length === 0) {
    return (<><PageHeader title="Orders" /><p className="text-sm text-body">No locations are assigned to your account yet.</p></>);
  }
  const locId = scoped.find((l) => (l.slug === sp.loc || l.id === sp.loc))?.id ?? scoped[0].id;

  // Recovery before listing: confirm any order Stripe says was paid but whose
  // webhook never landed, so it shows up here; resend queued alerts afterwards.
  await reconcileRecentPending({ locationId: locId, limit: 10 });
  after(async () => { await dispatchAllNotifications(); });

  const [live, orderingStatus] = await Promise.all([listLiveOrders(locId), getOrderingStatusById(locId)]);

  const awaiting = live.filter((o) => o.status === "paid").length;
  const inKitchen = live.filter((o) => o.status === "accepted" || o.status === "preparing").length;
  const enRoute = live.filter((o) => o.status === "ready_for_collection" || o.status === "out_for_delivery").length;

  return (
    <>
      <PageHeader title="Orders" description="Online collection & delivery orders." actions={<LocationSwitcher locations={scoped} current={locId} />} />

      <div className="mb-6">
        <OrderingToggle locationId={locId} initialAccepting={orderingStatus.accepting} initialMessage={orderingStatus.message} />
      </div>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="New (awaiting accept)" value={awaiting} />
        <Stat label="In the kitchen" value={inKitchen} />
        <Stat label="Ready / en route" value={enRoute} />
        <Stat label="Live total" value={live.length} />
      </div>

      {/* The sidebar carries one Orders entry rather than five, so every
          order screen has to be reachable from here. */}
      <nav className="mt-8 grid gap-4 sm:grid-cols-2" aria-label="Order screens">
        {DESTINATIONS.map((d) => (
          <Link
            key={d.href}
            href={`${d.href}?loc=${locId}`}
            className="group flex items-center justify-between gap-4 rounded-lg border border-sand bg-surface p-5 transition-colors hover:border-brass/50 hover:bg-bg/30"
          >
            <span className="flex items-center gap-3">
              <d.icon className="h-6 w-6 shrink-0 text-brass" strokeWidth={1.5} />
              <span>
                <span className="block font-medium text-text">{d.label}</span>
                <span className="block text-sm text-body">{d.description}</span>
              </span>
            </span>
            <ArrowRight className="h-4 w-4 shrink-0 text-body transition-transform group-hover:translate-x-0.5 group-hover:text-primary" aria-hidden />
          </Link>
        ))}
      </nav>
    </>
  );
}
