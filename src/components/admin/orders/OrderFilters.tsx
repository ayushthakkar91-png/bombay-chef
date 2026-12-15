import Link from "next/link";
import { Search, X } from "lucide-react";

import { type OrderStatus } from "@/lib/ordering/constants";

/**
 * The filters for All orders.
 *
 * A plain GET form on purpose. Every choice lands in the URL, so a filtered
 * view can be bookmarked or sent to the other branch, it survives with
 * JavaScript off, and there is no second copy of the state to drift out of
 * step with the table.
 *
 * Everything is on screen. An earlier version hid payment, type and dates
 * behind a disclosure, which saved a row of space and cost the ability to
 * see what was filtering the list — with two payment methods and two
 * fulfilment types there is nothing here worth hiding.
 *
 * Status stays a row of links rather than a field in the form: it is the
 * one choice made constantly, and a link is one click where a select plus
 * Apply is three.
 */

export type FilterState = {
  loc: string;
  status: string;
  payments: string[];
  fulfilments: string[];
  from: string;
  to: string;
  q: string;
};

const PAYMENTS = [
  { value: "card", label: "Card" },
  { value: "cash", label: "Cash" },
];

const FULFILMENTS = [
  { value: "delivery", label: "Delivery" },
  { value: "collection", label: "Collection" },
];

const QUICK_DATES = [
  { value: "today", label: "Today" },
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
];

/** A checkbox that reads as a pressable chip, matching the dish editor. */
function Chip({ name, value, label, checked }: { name: string; value: string; label: string; checked: boolean }) {
  return (
    <label className="inline-flex cursor-pointer select-none items-center gap-2 rounded-full border border-sand bg-surface px-3 py-1.5 text-sm text-body transition-colors hover:border-brass/50 has-[:checked]:border-brass has-[:checked]:bg-brass/10 has-[:checked]:text-[#6b5418]">
      <input type="checkbox" name={name} value={value} defaultChecked={checked} className="h-3.5 w-3.5 accent-brass" />
      {label}
    </label>
  );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-sm text-body">{label}</span>
      {children}
    </div>
  );
}

export function OrderFilters({
  state,
  statusOptions,
  active,
}: {
  state: FilterState;
  statusOptions: { value: string; label: string; statuses?: OrderStatus[] }[];
  /** How many filters beyond the chosen status are narrowing the list. */
  active: number;
}) {
  const statusHref = (status: string) => {
    const sp = new URLSearchParams();
    sp.set("loc", state.loc);
    sp.set("status", status);
    if (state.q) sp.set("q", state.q);
    for (const p of state.payments) sp.append("pay", p);
    for (const f of state.fulfilments) sp.append("mode", f);
    if (state.from) sp.set("from", state.from);
    if (state.to) sp.set("to", state.to);
    return `/admin/orders/history?${sp.toString()}`;
  };

  return (
    <div className="mb-5 overflow-hidden rounded-lg border border-sand bg-surface">
      <nav className="flex flex-wrap gap-1 border-b border-sand p-2" aria-label="Which orders">
        {statusOptions.map((o) => {
          const current = o.value === state.status;
          return (
            <Link
              key={o.value}
              href={statusHref(o.value)}
              aria-current={current ? "page" : undefined}
              className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
                current ? "bg-primary text-on-dark" : "text-body hover:bg-sand/50 hover:text-text"
              }`}
            >
              {o.label}
            </Link>
          );
        })}
      </nav>

      <form method="get" action="/admin/orders/history" className="flex flex-col gap-4 p-4">
        <input type="hidden" name="loc" value={state.loc} />
        <input type="hidden" name="status" value={state.status} />

        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div className="relative min-w-0 flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-body/60" aria-hidden />
            <input
              type="search"
              name="q"
              defaultValue={state.q}
              aria-label="Search by customer or order code"
              placeholder="Name, phone, email or order code"
              className="h-10 w-full rounded-md border border-sand bg-surface pl-9 pr-3 text-sm text-text placeholder:text-body/60 transition-colors hover:border-brass/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            />
          </div>

          <Group label="Payment">
            {PAYMENTS.map((p) => (
              <Chip key={p.value} name="pay" value={p.value} label={p.label} checked={state.payments.includes(p.value)} />
            ))}
          </Group>

          <Group label="Type">
            {FULFILMENTS.map((f) => (
              <Chip key={f.value} name="mode" value={f.value} label={f.label} checked={state.fulfilments.includes(f.value)} />
            ))}
          </Group>
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-sand pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="from" className="text-sm text-body">From</label>
            <input
              id="from"
              type="date"
              name="from"
              defaultValue={state.from}
              className="h-10 rounded-md border border-sand bg-surface px-3 text-sm text-text transition-colors hover:border-brass/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            />
            <label htmlFor="to" className="text-sm text-body">to</label>
            <input
              id="to"
              type="date"
              name="to"
              defaultValue={state.to}
              className="h-10 rounded-md border border-sand bg-surface px-3 text-sm text-text transition-colors hover:border-brass/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_DATES.map((d) => (
              <Link
                key={d.value}
                href={periodHref(state, d.value)}
                className="rounded-md border border-sand px-2.5 py-1.5 text-xs text-body transition-colors hover:bg-sand/50 hover:text-text"
              >
                {d.label}
              </Link>
            ))}
          </div>

          <div className="ml-auto flex items-center gap-2">
            {active > 0 && (
              <Link
                href={`/admin/orders/history?loc=${state.loc}&status=${state.status}`}
                className="inline-flex h-10 items-center gap-1.5 rounded-md px-3 text-sm text-body transition-colors hover:bg-sand/50 hover:text-text"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
                Clear {active}
              </Link>
            )}
            <button
              type="submit"
              className="h-10 rounded-md bg-primary px-5 text-sm font-medium text-on-dark transition-colors hover:bg-primary-dark active:scale-[0.98]"
            >
              Apply
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

/** London "today" as yyyy-mm-dd, which is what a date input expects. */
function londonToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
}

function periodHref(state: FilterState, days: string): string {
  const sp = new URLSearchParams();
  sp.set("loc", state.loc);
  sp.set("status", state.status);
  if (state.q) sp.set("q", state.q);
  for (const p of state.payments) sp.append("pay", p);
  for (const f of state.fulfilments) sp.append("mode", f);

  const today = londonToday();
  sp.set("to", today);
  if (days === "today") {
    sp.set("from", today);
  } else {
    const d = new Date(`${today}T12:00:00Z`);
    d.setDate(d.getDate() - (Number(days) - 1));
    sp.set("from", new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(d));
  }
  return `/admin/orders/history?${sp.toString()}`;
}
