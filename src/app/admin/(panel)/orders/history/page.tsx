import Link from "next/link";

import { requireStaff } from "@/lib/auth/dal";
import { scopedLocationIds, filterScoped } from "@/lib/auth/scope";
import { listLocations } from "@/lib/repositories/admin-locations";
import { listOrdersPage, summariseOrders, type OrderFilters as Filters, type PaymentMethod } from "@/lib/repositories/orders";
import { ORDER_STATUS_LABEL, type OrderStatus, type Fulfilment } from "@/lib/ordering/constants";
import { PageHeader } from "@/components/admin/ui";
import { LocationSwitcher } from "@/components/admin/reservations/LocationSwitcher";
import { OrdersTable } from "@/components/admin/orders/OrdersTable";
import { OrderFilters, type FilterState } from "@/components/admin/orders/OrderFilters";
import { OrderSummary } from "@/components/admin/orders/OrderSummary";
import { OrdersNav } from "@/components/admin/orders/OrdersNav";

const VIEWS: { value: string; label: string; statuses?: OrderStatus[] }[] = [
  { value: "past", label: "Past", statuses: ["completed", "cancelled", "refunded"] },
  { value: "completed", label: "Completed", statuses: ["completed"] },
  { value: "refunded", label: "Refunded", statuses: ["refunded"] },
  { value: "cancelled", label: "Cancelled", statuses: ["cancelled"] },
  { value: "pending_payment", label: "Abandoned", statuses: ["pending_payment"] },
  { value: "all", label: "All", statuses: undefined },
];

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

  const PAGE_SIZE = 10;
  const page = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);
  const [{ orders, total }, summary] = await Promise.all([
    listOrdersPage(locId, { ...filters, page, pageSize: PAGE_SIZE }),
    summariseOrders(locId, filters),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const state: FilterState = {
    loc: locId,
    status: view.value,
    payments,
    fulfilments,
    from,
    to,
    q,
  };
  // What is narrowing the list beyond the chosen view, so nothing is on
  // quietly inside the collapsed section.
  const activeCount = (payments.length ? 1 : 0) + (fulfilments.length ? 1 : 0) + (from ? 1 : 0) + (to ? 1 : 0);

  const pageHref = (p: number) => {
    const params = new URLSearchParams();
    params.set("loc", locId);
    params.set("status", view.value);
    for (const v of payments) params.append("pay", v);
    for (const v of fulfilments) params.append("mode", v);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (q) params.set("q", q);
    params.set("page", String(p));
    return `/admin/orders/history?${params.toString()}`;
  };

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
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            <p className="text-sm text-body">
              {total === 0 ? "No orders" : `${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, total)} of ${total}`}
            </p>
            {q && <p className="text-sm text-body">Matching <span className="font-medium text-text">{q}</span></p>}
          </div>

          <OrdersTable orders={orders} locationId={locId} />

          {pages > 1 && (
            <nav className="mt-4 flex items-center justify-between text-sm" aria-label="Pages">
              {page > 1 ? <Link href={pageHref(page - 1)} className="rounded-md border border-sand px-3 py-2 text-body transition-colors hover:bg-sand/50">← Newer</Link> : <span />}
              <span className="text-body">Page {page} of {pages}</span>
              {page < pages ? <Link href={pageHref(page + 1)} className="rounded-md border border-sand px-3 py-2 text-body transition-colors hover:bg-sand/50">Older →</Link> : <span />}
            </nav>
          )}

          <p className="mt-3 text-xs text-body">Statuses: {Object.values(ORDER_STATUS_LABEL).join(" · ")}</p>
        </div>

        <OrderSummary {...summary} />
      </div>
    </>
  );
}
