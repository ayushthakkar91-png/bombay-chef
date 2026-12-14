"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";

export type BranchBreakdownRow = {
  locationId: string;
  name: string;
  revenuePence: number;
  orders: number;
  avgOrderPence: number;
  newCustomers: number;
};

const gbp = (pence: number) => `£${(pence / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type Key = "name" | "revenuePence" | "orders" | "avgOrderPence" | "newCustomers";

const COLUMNS: { key: Key; label: string; numeric: boolean }[] = [
  { key: "name", label: "Branch", numeric: false },
  { key: "revenuePence", label: "Turnover", numeric: true },
  { key: "orders", label: "Orders", numeric: true },
  { key: "avgOrderPence", label: "Avg order", numeric: true },
  { key: "newCustomers", label: "New customers", numeric: true },
];

/**
 * Branch against branch for the last 30 days.
 *
 * Sorting is held here rather than in the URL: it is a way of reading one
 * table, not a view worth linking to, and a round trip to re-order five
 * rows would be slower than the glance it serves.
 */
export function BranchBreakdown({ rows }: { rows: BranchBreakdownRow[] }) {
  const [sort, setSort] = useState<{ key: Key; desc: boolean }>({ key: "revenuePence", desc: true });

  if (rows.length === 0) {
    return (
      <div className="flex flex-col items-center gap-1 px-5 py-12 text-center">
        <p className="text-sm font-medium text-text">No trading in the last 30 days</p>
        <p className="max-w-xs text-xs text-body">Each branch appears here once it takes a paid order.</p>
      </div>
    );
  }

  const sorted = [...rows].sort((a, b) => {
    const dir = sort.desc ? -1 : 1;
    if (sort.key === "name") return a.name.localeCompare(b.name) * dir;
    return (a[sort.key] - b[sort.key]) * dir;
  });

  // Totals, so the table answers "and altogether?" without mental arithmetic.
  const total = rows.reduce(
    (t, r) => ({ revenuePence: t.revenuePence + r.revenuePence, orders: t.orders + r.orders, newCustomers: t.newCustomers + r.newCustomers }),
    { revenuePence: 0, orders: 0, newCustomers: 0 },
  );
  const totalAvg = total.orders ? Math.round(total.revenuePence / total.orders) : 0;
  const best = Math.max(...rows.map((r) => r.revenuePence));

  const toggle = (key: Key) =>
    setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: key !== "name" }));

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[34rem] border-collapse text-sm">
        <thead>
          <tr className="border-b border-sand">
            {COLUMNS.map((c) => {
              const active = sort.key === c.key;
              const Icon = sort.desc ? ArrowDown : ArrowUp;
              return (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={active ? (sort.desc ? "descending" : "ascending") : "none"}
                  className={`px-5 py-2.5 font-medium ${c.numeric ? "text-right" : "text-left"}`}
                >
                  <button
                    type="button"
                    onClick={() => toggle(c.key)}
                    className={`group inline-flex items-center gap-1 text-xs uppercase tracking-wider transition-colors hover:text-text ${
                      active ? "text-text" : "text-body/70"
                    } ${c.numeric ? "flex-row-reverse" : ""}`}
                  >
                    {c.label}
                    <Icon
                      className={`h-3 w-3 transition-opacity ${active ? "opacity-100" : "opacity-0 group-hover:opacity-40"}`}
                      aria-hidden
                    />
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody className="divide-y divide-sand">
          {sorted.map((r) => (
            <tr key={r.locationId} className="transition-colors hover:bg-bg/60">
              <th scope="row" className="px-5 py-3 text-left font-medium text-text">
                <span className="flex items-center gap-2">
                  {r.name}
                  {r.revenuePence === best && rows.length > 1 && (
                    <span className="rounded-full bg-brass/12 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-brass">Top</span>
                  )}
                </span>
              </th>
              <td className="px-5 py-3 text-right tabular-nums text-text">{gbp(r.revenuePence)}</td>
              <td className="px-5 py-3 text-right tabular-nums text-body">{r.orders.toLocaleString("en-GB")}</td>
              <td className="px-5 py-3 text-right tabular-nums text-body">{gbp(r.avgOrderPence)}</td>
              <td className="px-5 py-3 text-right tabular-nums text-body">{r.newCustomers.toLocaleString("en-GB")}</td>
            </tr>
          ))}
        </tbody>
        {rows.length > 1 && (
          <tfoot>
            <tr className="border-t border-sand bg-bg/40">
              <th scope="row" className="px-5 py-2.5 text-left text-xs font-semibold uppercase tracking-wider text-body/70">All branches</th>
              <td className="px-5 py-2.5 text-right font-semibold tabular-nums text-text">{gbp(total.revenuePence)}</td>
              <td className="px-5 py-2.5 text-right tabular-nums text-body">{total.orders.toLocaleString("en-GB")}</td>
              <td className="px-5 py-2.5 text-right tabular-nums text-body">{gbp(totalAvg)}</td>
              <td className="px-5 py-2.5 text-right tabular-nums text-body">{total.newCustomers.toLocaleString("en-GB")}</td>
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
