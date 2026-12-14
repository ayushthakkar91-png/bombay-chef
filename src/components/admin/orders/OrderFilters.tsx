import Link from "next/link";
import { Search, X } from "lucide-react";

import { type OrderStatus } from "@/lib/ordering/constants";

/**
 * The history filters.
 *
 * This is a plain GET form on purpose. Every choice lands in the URL, so a
 * filtered view can be bookmarked, shared with the other branch, or simply
 * reloaded; it survives with JavaScript switched off; and there is no
 * client-side copy of the state to drift out of step with what is on screen.
 *
 * Only what a staff member reaches for daily is open by default. The rest
 * sits inside a <details>, which is a disclosure the browser already knows
 * how to do, rather than a modal in front of the table they came to read.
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

const PAYMENTS: { value: string; label: string }[] = [
  { value: "card", label: "Card" },
  { value: "cash", label: "Cash" },
];

const FULFILMENTS: { value: string; label: string }[] = [
  { value: "delivery", label: "Delivery" },
  { value: "collection", label: "Collection" },
];

const PERIODS: { value: string; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "7", label: "Last 7 days" },
  { value: "30", label: "Last 30 days" },
  { value: "", label: "All time" },
];

function Check({
  name,
  value,
  label,
  checked,
}: {
  name: string;
  value: string;
  label: string;
  checked: boolean;
}) {
  return (
    <label className="inline-flex cursor-pointer select-none items-center gap-2 text-sm text-body transition-colors hover:text-text">
      <input
        type="checkbox"
        name={name}
        value={value}
        defaultChecked={checked}
        className="h-4 w-4 shrink-0 rounded-[4px] border-sand text-primary accent-[#5D0925] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      />
      {label}
    </label>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-medium uppercase tracking-wider text-body/70">{label}</span>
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
  /** How many non-default filters are on, so a hidden one cannot be forgotten. */
  active: number;
}) {
  return (
    <form
      method="get"
      action="/admin/orders/history"
      className="mb-5 rounded-lg border border-sand bg-surface"
    >
      <input type="hidden" name="loc" value={state.loc} />

      {/* The everyday row: which orders, and finding one by name or code. */}
      <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-end sm:gap-5">
        <Field label="Show">
          <select
            name="status"
            defaultValue={state.status}
            className="h-10 min-w-[11rem] rounded-md border border-sand bg-surface px-3 text-sm text-text transition-colors hover:border-brass/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            {statusOptions.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
        </Field>

        <Field label="Customer or code">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-body/60" aria-hidden />
            <input
              type="search"
              name="q"
              defaultValue={state.q}
              placeholder="Name, phone, email or order code"
              className="h-10 w-full rounded-md border border-sand bg-surface pl-9 pr-3 text-sm text-text placeholder:text-body/60 transition-colors hover:border-brass/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:w-72"
            />
          </div>
        </Field>

        <div className="flex items-center gap-2 sm:ml-auto">
          <button
            type="submit"
            className="h-10 rounded-md bg-primary px-4 text-sm font-medium text-on-dark transition-colors hover:bg-primary-dark active:scale-[0.98]"
          >
            Apply
          </button>
          {active > 0 && (
            <Link
              href={`/admin/orders/history?loc=${state.loc}`}
              className="inline-flex h-10 items-center gap-1.5 rounded-md border border-sand px-3 text-sm text-body transition-colors hover:bg-sand/50 hover:text-text"
            >
              <X className="h-3.5 w-3.5" aria-hidden />
              Clear
            </Link>
          )}
        </div>
      </div>

      <details open={active > 0} className="border-t border-sand">
        <summary className="cursor-pointer select-none px-4 py-2.5 text-sm text-body transition-colors marker:text-body/50 hover:text-text">
          Payment, type and dates
          {active > 0 && (
            <span className="ml-2 rounded-full bg-brass/15 px-2 py-0.5 text-xs font-medium text-[#6b5418]">
              {active} on
            </span>
          )}
        </summary>

        <div className="grid gap-5 border-t border-sand p-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Payment">
            <div className="flex flex-col gap-2">
              {PAYMENTS.map((p) => (
                <Check key={p.value} name="pay" value={p.value} label={p.label} checked={state.payments.includes(p.value)} />
              ))}
            </div>
          </Field>

          <Field label="Type">
            <div className="flex flex-col gap-2">
              {FULFILMENTS.map((f) => (
                <Check key={f.value} name="mode" value={f.value} label={f.label} checked={state.fulfilments.includes(f.value)} />
              ))}
            </div>
          </Field>

          <Field label="From">
            <input
              type="date"
              name="from"
              defaultValue={state.from}
              className="h-10 rounded-md border border-sand bg-surface px-3 text-sm text-text transition-colors hover:border-brass/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            />
          </Field>

          <Field label="To">
            <input
              type="date"
              name="to"
              defaultValue={state.to}
              className="h-10 rounded-md border border-sand bg-surface px-3 text-sm text-text transition-colors hover:border-brass/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            />
          </Field>
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-sand px-4 py-3">
          <span className="text-xs text-body/70">Quick dates</span>
          {PERIODS.map((p) => (
            <Link
              key={p.label}
              href={periodHref(state, p.value)}
              className="rounded-md border border-sand px-2.5 py-1 text-xs text-body transition-colors hover:bg-sand/50 hover:text-text"
            >
              {p.label}
            </Link>
          ))}
        </div>
      </details>
    </form>
  );
}

/** London "today" as yyyy-mm-dd, which is what a date input expects. */
function londonToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());
}

function periodHref(state: FilterState, days: string): string {
  const sp = new URLSearchParams();
  sp.set("loc", state.loc);
  if (state.status) sp.set("status", state.status);
  if (state.q) sp.set("q", state.q);
  for (const p of state.payments) sp.append("pay", p);
  for (const f of state.fulfilments) sp.append("mode", f);
  if (days !== "") {
    const today = londonToday();
    sp.set("to", today);
    if (days === "today") {
      sp.set("from", today);
    } else {
      const d = new Date(`${today}T12:00:00Z`);
      d.setDate(d.getDate() - (Number(days) - 1));
      sp.set("from", new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(d));
    }
  }
  return `/admin/orders/history?${sp.toString()}`;
}
