"use client";

import { useMemo, useState } from "react";
import Link from "next/link";

import type { Order } from "@/lib/repositories/orders";
import { ORDER_STATUS_LABEL, type OrderStatus } from "@/lib/ordering/constants";
import { Badge, EmptyState } from "@/components/admin/primitives";
import { Td, Th } from "@/components/admin/ui";

import { money } from "@/lib/format";
import { DINE_IN_PAYMENT_LABEL } from "@/lib/ordering/dine-in";

const TONE: Record<OrderStatus, "neutral" | "on" | "off" | "accent"> = {
  pending_payment: "off",
  paid: "accent",
  accepted: "accent",
  preparing: "accent",
  ready_for_collection: "accent",
  out_for_delivery: "accent",
  completed: "on",
  cancelled: "off",
  refunded: "off",
};

const londonDay = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date(iso));
const dayLabel = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric", month: "long", year: "numeric" }).format(new Date(iso));
const time = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

/** Orders shown per page. Paging happens here, not on the server. */
const PAGE_SIZE = 25;

type Day = {
  key: string;
  label: string;
  orders: Order[];
  totalPence: number;
  /** Orders whose money is not in totalPence: cancelled, refunded, unpaid. */
  excluded: number;
};

/**
 * Orders grouped by the day they were placed, newest day first.
 *
 * The whole filtered set arrives at once and paging happens in the browser,
 * so turning a page is instant and a day's heading can state the real count
 * and takings for that day rather than whatever part of it landed on this
 * page. The server caps the fetch, and the page says so if the cap is hit.
 */
function groupByDay(orders: Order[]): Day[] {
  const days = new Map<string, Day>();
  for (const o of orders) {
    const at = o.placedAt ?? o.createdAt;
    const key = londonDay(at);
    const day = days.get(key) ?? { key, label: dayLabel(at), orders: [], totalPence: 0, excluded: 0 };
    day.orders.push(o);
    // An order that was never paid for, or whose money went back, is not
    // takings. It is still counted, and the heading says how many, so the
    // figure and the row count cannot silently disagree.
    if (o.status === "pending_payment" || o.status === "cancelled" || o.status === "refunded") {
      day.excluded++;
    } else {
      day.totalPence += o.totalPence;
    }
    days.set(key, day);
  }
  return [...days.values()].sort((a, b) => b.key.localeCompare(a.key));
}

export function OrdersTable({ orders }: { orders: Order[] }) {
  const [page, setPage] = useState(1);

  // Newest first, whatever order the rows arrived in.
  const sorted = useMemo(
    () => [...orders].sort((a, b) => (b.placedAt ?? b.createdAt).localeCompare(a.placedAt ?? a.createdAt)),
    [orders],
  );

  const pages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const slice = sorted.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const days = groupByDay(slice);

  if (orders.length === 0) {
    return <EmptyState title="No orders" description="No orders match this filter yet." />;
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-body tabular-nums">
        {sorted.length === 1
          ? "1 order"
          : `${(current - 1) * PAGE_SIZE + 1}–${Math.min(current * PAGE_SIZE, sorted.length)} of ${sorted.length} orders`}
      </p>

      {days.map((day) => (
        <section key={day.key} className="overflow-hidden rounded-lg border border-sand bg-surface">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-sand bg-bg/50 px-4 py-2.5">
            <h3 className="text-sm font-semibold text-text">{day.label}</h3>
            <p className="text-sm text-body tabular-nums">
              {day.orders.length - day.excluded} {day.orders.length - day.excluded === 1 ? "order" : "orders"}
              <span className="mx-1.5 text-body/50">·</span>
              <span className="font-medium text-text">{money(day.totalPence)}</span>
              {day.excluded > 0 && (
                <span className="text-body/70"> · {day.excluded} not counted</span>
              )}
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              {/* Type and payment sit under the order code rather than in
                  columns of their own. Eight columns did not fit beside the
                  Overview panel, and "Delivery · Cash" is read as one fact
                  about the order anyway. */}
              <thead className="border-b border-sand">
                <tr>
                  <Th className="whitespace-nowrap">Time</Th>
                  <Th className="whitespace-nowrap">Order</Th>
                  <Th>Customer</Th>
                  <Th className="whitespace-nowrap text-right">Total</Th>
                  <Th className="whitespace-nowrap">Status</Th>
                  <Th className="w-px" />
                </tr>
              </thead>
              <tbody className="divide-y divide-sand">
                {day.orders.map((o) => (
                  <tr key={o.id} className="transition-colors hover:bg-bg/30">
                    <Td className="whitespace-nowrap align-top tabular-nums text-body">{time(o.placedAt ?? o.createdAt)}</Td>
                    <Td className="whitespace-nowrap align-top">
                      <Link href={`/admin/orders/${o.id}`} className="font-medium text-primary underline-offset-2 hover:underline">
                        {o.code}
                      </Link>
                      <span className="mt-0.5 flex items-center gap-1.5 text-xs capitalize text-body">
                        {o.source === "dine_in" ? "Dine-in" : o.fulfilment}
                        <span className="text-body/50">·</span>
                        {/* Cash is called out because it is money still to be
                            collected at the door, not a payment already taken. */}
                        {o.source === "dine_in"
                          ? <span className="normal-case">{DINE_IN_PAYMENT_LABEL}</span>
                          : o.paymentMethod === "cash"
                            ? <span className="font-medium text-[#3a6b2e]">Cash</span>
                            : <span>Card</span>}
                      </span>
                    </Td>
                    <Td className="align-top text-body">{o.contactName ?? "—"}</Td>
                    <Td className="whitespace-nowrap align-top text-right tabular-nums">{money(o.totalPence)}</Td>
                    <Td className="align-top"><Badge tone={TONE[o.status]}>{ORDER_STATUS_LABEL[o.status]}</Badge></Td>
                    {/* View only. Accept and Cancel belong to the live queue,
                        and stacking them here made every row three lines
                        tall and pushed the table off the page. The detail
                        view carries the same actions where there is room. */}
                    <Td className="align-top text-right">
                      <Link
                        href={`/admin/orders/${o.id}`}
                        className="inline-block whitespace-nowrap rounded-md border border-sand px-2.5 py-1 text-xs text-body transition-colors hover:bg-sand/50 hover:text-text"
                      >
                        View
                      </Link>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}

      {pages > 1 && (
        <nav className="flex items-center justify-between text-sm" aria-label="Pages">
          <button
            type="button"
            onClick={() => setPage(current - 1)}
            disabled={current === 1}
            className="rounded-md border border-sand px-3 py-2 text-body transition-colors hover:bg-sand/50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            ← Newer
          </button>
          <span className="text-body tabular-nums">Page {current} of {pages}</span>
          <button
            type="button"
            onClick={() => setPage(current + 1)}
            disabled={current === pages}
            className="rounded-md border border-sand px-3 py-2 text-body transition-colors hover:bg-sand/50 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Older →
          </button>
        </nav>
      )}
    </div>
  );
}
