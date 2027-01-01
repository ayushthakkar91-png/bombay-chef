import { requireStaff } from "@/lib/auth/dal";
import { scopedLocationIds, filterScoped } from "@/lib/auth/scope";
import { listLocations } from "@/lib/repositories/admin-locations";
import { leavesOutDineIn, listOrdersPage, summariseOrders, type OrderFilters as Filters, type PaymentMethod } from "@/lib/repositories/orders";
import { type OrderStatus, type Fulfilment } from "@/lib/ordering/constants";
import { PageHeader } from "@/components/admin/ui";
import { LocationSwitcher } from "@/components/admin/reservations/LocationSwitcher";
import { OrdersTable } from "@/components/admin/orders/OrdersTable";
import { OrderFilters, type FilterState } from "@/components/admin/orders/OrderFilters";
import { OrderSummary } from "@/components/admin/orders/OrderSummary";
import { OrdersNav } from "@/components/admin/orders/OrdersNav";

// "All" leads and is the default. Landing on "Past" meant the newest thing
// on screen was the newest COMPLETED order, which at a branch that does not
// press Complete is weeks old, and the screen looked broken rather than
// filtered.
/**
 * A basket that never reached payment is not an order.
 *
 * The default view deliberately leaves out pending_payment. Those rows are
 * abandoned checkouts — somebody opened the basket, got as far as the
 * payment page and closed the tab — and listing them beside real orders
 * made the day read "3 orders" when one was real. They keep their own tab
 * for when that is the question being asked.
 */
const REAL: OrderStatus[] = [
  "paid",
  "accepted",
  "preparing",
  "ready_for_collection",
  "out_for_delivery",
  "completed",
  "cancelled",
  "refunded",
];

const VIEWS: { value: string; label: string; statuses?: OrderStatus[] }[] = [
  { value: "all", label: "All", statuses: REAL },
  { value: "completed", label: "Completed", statuses: ["completed"] },
  { value: "past", label: "Past", statuses: ["completed", "cancelled", "refunded"] },
  { value: "refunded", label: "Refunded", statuses: ["refunded"] },
  { value: "cancelled", label: "Cancelled", statuses: ["cancelled"] },
  { value: "pending_payment", label: "Abandoned", statuses: ["pending_payment"] },
];

/**
 * How many matching orders are sent to the browser at once.
 *
 * Paging happens in the page, not in the query, so turning a page costs
 * nothing and a day's heading can state that day's real takings. The cap
 * keeps a careless filter from shipping the entire order history; the page
 * says so plainly when it is reached rather than silently truncating.
 */
const FETCH_CAP = 500;

const PAYMENT_VALUES: PaymentMethod[] = ["cash", "card"];
const FULFILMENT_VALUES: Fulfilment[] = ["delivery", "collection"];

/** A repeatable query parameter arrives as a string, an array, or not at all. */
function many(v: string | string[] | undefined): string[] {
  if (!v) return [];
  return (Array.isArray(v) ? v : [v]).filter(Boolean);
}

/** yyyy-mm-dd or nothing. Anything else is a typed URL, not a date. */
function asDate(v: string | undefined): string {
  return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "";
}

export default async function OrderHistoryPage({
  searchParams,
}: {
  searchParams: Promise<{
    loc?: string; status?: string; page?: string;
    pay?: string | string[]; mode?: string | string[];
    from?: string; to?: string; q?: string;
  }>;
}) {
  const ctx = await requireStaff();
  const sp = await searchParams;
  const scoped = filterScoped(await listLocations(false), scopedLocationIds(ctx));
  if (scoped.length === 0) {
    return (<><PageHeader title="Order history" /><p className="text-sm text-body">No locations are assigned to your account yet.</p></>);
  }
  const locId = scoped.find((l) => (l.slug === sp.loc || l.id === sp.loc))?.id ?? scoped[0].id;
  const view = VIEWS.find((f) => f.value === sp.status) ?? VIEWS[0];

  // Only values the database actually holds survive from the URL, so a
  // hand-typed ?pay=cheque narrows nothing instead of returning nothing.
  const payments = many(sp.pay).filter((p): p is PaymentMethod => (PAYMENT_VALUES as string[]).includes(p));
  const fulfilments = many(sp.mode).filter((f): f is Fulfilment => (FULFILMENT_VALUES as string[]).includes(f));
  const from = asDate(sp.from);
  const to = asDate(sp.to);
  const q = (sp.q ?? "").trim();

  // An unticked group means "all of them", not "none of them": a staff member
  // who has touched nothing is asking for everything.
  const filters: Filters = {
    statuses: view.statuses,
    payments: payments.length ? payments : undefined,
    fulfilments: fulfilments.length ? fulfilments : undefined,
    from: from || undefined,
    to: to || undefined,
    q: q || undefined,
  };

  const [{ orders, total }, summary] = await Promise.all([
    listOrdersPage(locId, { ...filters, page: 1, pageSize: FETCH_CAP }),
    summariseOrders(locId, filters),
  ]);
  const capped = total > orders.length;

  const state: FilterState = {
    loc: locId,
    status: view.value,
    payments,
    fulfilments,
    from,
    to,
    q,
  };
  // What is narrowing the list beyond the chosen view, so a filter that is
  // on cannot be forgotten about.
  const activeCount =
    (payments.length ? 1 : 0) + (fulfilments.length ? 1 : 0) + (from ? 1 : 0) + (to ? 1 : 0) + (q ? 1 : 0);

  return (
    <>
      <PageHeader
        title="All orders"
        description="Every order at this branch, newest first."
        actions={<LocationSwitcher locations={scoped} current={locId} />}
      />

      <OrdersNav current="history" locationId={locId} />
      <OrderFilters state={state} statusOptions={VIEWS} active={activeCount} />

      {/* The table is the task; the totals sit beside it rather than above,
          so narrowing the filter does not push the orders off the screen. */}
      <div className="grid gap-6 lg:grid-cols-[1fr_18rem] lg:items-start">
        <div className="min-w-0">
          {q && (
            <p className="mb-3 text-sm text-body">
              Matching <span className="font-medium text-text">{q}</span>
            </p>
          )}

          {leavesOutDineIn(filters.payments) && (
            <p className="mb-3 text-sm text-body">
              Dine-in tables are not listed under Cash. They pay at the till and how they paid is not recorded.
              Clear the payment filter to see them.
            </p>
          )}

          {capped && (
            <p role="status" className="mb-3 rounded-md border border-sand bg-brass/8 px-4 py-2.5 text-sm text-body">
              Showing the {orders.length.toLocaleString("en-GB")} most recent of {total.toLocaleString("en-GB")} matching orders.
              Narrow the dates to see the rest.
            </p>
          )}

          <OrdersTable orders={orders} />
        </div>

        {summary ? (
          <OrderSummary {...summary} />
        ) : (
          <p role="alert" className="rounded-lg border border-sand bg-surface px-5 py-6 text-sm text-body">
            The totals could not be loaded. Refresh the page to try again.
          </p>
        )}
      </div>
    </>
  );
}
