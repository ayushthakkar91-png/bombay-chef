import Link from "next/link";
import { Search } from "lucide-react";

import type { LoyaltyMember } from "@/lib/repositories/admin-loyalty";
import { PENCE_PER_POINT, TIER_LABEL } from "@/lib/loyalty/constants";
import { Badge } from "../primitives";
import { Td, Th } from "../ui";

const gbp = (pence: number) => `£${(pence / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "2-digit" }).format(new Date(iso)) : "—";

const SORTS = [
  { value: "points", label: "Most points" },
  { value: "lifetime", label: "Most earned" },
  { value: "recent", label: "Last ordered" },
  { value: "name", label: "Name" },
] as const;

/**
 * Who holds points, and how many.
 *
 * Search and sort go through the URL rather than client state, so a filtered
 * list can be handed to somebody else, and the page keeps working without
 * JavaScript. The balance is shown in money as well as points because that
 * is the figure that matters when a customer disputes it.
 */
export function LoyaltyMembersTable({
  members,
  total,
  page,
  pageSize,
  query,
  sort,
  days,
}: {
  members: LoyaltyMember[];
  total: number;
  page: number;
  pageSize: number;
  query: string;
  sort: string;
  days: number;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const href = (next: { page?: number; sort?: string; q?: string }) => {
    const sp = new URLSearchParams();
    sp.set("days", String(days));
    const qq = next.q ?? query;
    if (qq) sp.set("q", qq);
    sp.set("sort", next.sort ?? sort);
    sp.set("page", String(next.page ?? 1));
    return `/admin/reports/loyalty?${sp.toString()}`;
  };

  return (
    <div>
      <form method="get" className="flex flex-wrap items-center gap-2 border-b border-sand px-5 py-3">
        <input type="hidden" name="days" value={days} />
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-body/60" aria-hidden />
          <input
            type="search"
            name="q"
            defaultValue={query}
            placeholder="Name or email"
            aria-label="Search members"
            className="h-9 w-56 rounded-md border border-sand bg-surface pl-8 pr-3 text-sm text-text placeholder:text-body/60 transition-colors hover:border-brass/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          />
        </div>
        <select
          name="sort"
          defaultValue={sort}
          aria-label="Sort members"
          className="h-9 rounded-md border border-sand bg-surface px-2.5 text-sm text-text transition-colors hover:border-brass/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          {SORTS.map((s) => (
            <option key={s.value} value={s.value}>{s.label}</option>
          ))}
        </select>
        <button
          type="submit"
          className="h-9 rounded-md bg-primary px-3 text-sm font-medium text-on-dark transition-colors hover:bg-primary-dark active:scale-[0.98]"
        >
          Search
        </button>
        <span className="ml-auto text-sm text-body tabular-nums">
          {total === 0 ? "None" : `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} of ${total}`}
        </span>
      </form>

      {members.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-body">
          {query ? `Nobody matches “${query}”.` : "No customer accounts yet."}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead className="border-b border-sand bg-bg/40">
              {/* Points and what they are worth are one fact, so they share
                  a column rather than each taking one. Same for orders and
                  spend. Eight columns did not fit beside the side panel. */}
              <tr>
                <Th>Customer</Th>
                <Th className="whitespace-nowrap">Tier</Th>
                <Th className="whitespace-nowrap text-right">Points held</Th>
                <Th className="whitespace-nowrap text-right">Earned ever</Th>
                <Th className="whitespace-nowrap text-right">Orders</Th>
                <Th className="whitespace-nowrap text-right">Last order</Th>
              </tr>
            </thead>
            <tbody className="divide-y divide-sand">
              {members.map((m) => (
                <tr key={m.customerId} className="transition-colors hover:bg-bg/30">
                  <Td>
                    <Link href={`/admin/customers/${m.customerId}`} className="block min-w-0">
                      <span className="block truncate font-medium text-text">{m.name ?? "Unnamed"}</span>
                      <span className="block truncate text-xs text-body">{m.email ?? "no email"}</span>
                    </Link>
                  </Td>
                  <Td><Badge tone="accent">{TIER_LABEL[m.tier]}</Badge></Td>
                  <Td className="whitespace-nowrap text-right">
                    <span className="block font-medium tabular-nums text-text">{m.pointsBalance.toLocaleString("en-GB")}</span>
                    <span className="block text-xs tabular-nums text-body">{gbp(m.pointsBalance * PENCE_PER_POINT)}</span>
                  </Td>
                  <Td className="text-right tabular-nums text-body">{m.pointsLifetime.toLocaleString("en-GB")}</Td>
                  <Td className="whitespace-nowrap text-right">
                    <span className="block tabular-nums text-text">{m.ordersCount.toLocaleString("en-GB")}</span>
                    <span className="block text-xs tabular-nums text-body">{m.lifetimeValuePence ? gbp(m.lifetimeValuePence) : "—"}</span>
                  </Td>
                  <Td className="whitespace-nowrap text-right text-body">{day(m.lastOrderAt)}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {pages > 1 && (
        <nav className="flex items-center justify-between border-t border-sand px-5 py-3 text-sm" aria-label="Pages">
          {page > 1 ? (
            <Link href={href({ page: page - 1 })} className="rounded-md border border-sand px-3 py-1.5 text-body transition-colors hover:bg-sand/50">← Previous</Link>
          ) : <span />}
          <span className="text-body">Page {page} of {pages}</span>
          {page < pages ? (
            <Link href={href({ page: page + 1 })} className="rounded-md border border-sand px-3 py-1.5 text-body transition-colors hover:bg-sand/50">Next →</Link>
          ) : <span />}
        </nav>
      )}
    </div>
  );
}
