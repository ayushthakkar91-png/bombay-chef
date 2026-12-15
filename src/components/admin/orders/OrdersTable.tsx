"use client";

import Link from "next/link";

import type { Order } from "@/lib/repositories/orders";
import { ORDER_STATUS_LABEL, type OrderStatus } from "@/lib/ordering/constants";
import { Badge, EmptyState } from "@/components/admin/primitives";
import { Td, Th } from "@/components/admin/ui";
import { OrderActions } from "./OrderActions";

import { money } from "@/lib/format";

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

type Day = { key: string; label: string; orders: Order[]; totalPence: number };

/**
 * Orders grouped by the day they were placed.
 *
 * A flat list dated every row made "how did Thursday go" a counting
 * exercise. Each day now carries its own heading with the count and the
 * takings, and the rows below it only need the time.
 *
 * Grouping happens over the page that was fetched, not the whole result,
 * so a day split across two pages shows a partial total on each. The days
 * are headings for the rows beneath them rather than a report; the
 * Overview panel is where the figure for the whole filter lives.
 */
function groupByDay(orders: Order[]): Day[] {
  const days = new Map<string, Day>();
  for (const o of orders) {
    const at = o.placedAt ?? o.createdAt;
    const key = londonDay(at);
    const day = days.get(key) ?? { key, label: dayLabel(at), orders: [], totalPence: 0 };
    day.orders.push(o);
    // An order that was never paid for is not takings.
    if (o.status !== "pending_payment" && o.status !== "cancelled" && o.status !== "refunded") {
      day.totalPence += o.totalPence;
    }
    days.set(key, day);
  }
  return [...days.values()];
}

export function OrdersTable({ orders, locationId }: { orders: Order[]; locationId: string }) {
  if (orders.length === 0) {
    return <EmptyState title="No orders" description="No orders match this filter yet." />;
  }
  return (
    <div className="flex flex-col gap-4">
      {groupByDay(orders).map((day) => (
        <section key={day.key} className="overflow-hidden rounded-lg border border-sand bg-surface">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-sand bg-bg/50 px-4 py-2.5">
            <h3 className="text-sm font-semibold text-text">{day.label}</h3>
            <p className="text-sm text-body tabular-nums">
              {day.orders.length} {day.orders.length === 1 ? "order" : "orders"}
              <span className="mx-1.5 text-body/50">·</span>
              <span className="font-medium text-text">{money(day.totalPence)}</span>
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse">
              <thead className="border-b border-sand">
                <tr>
                  <Th className="whitespace-nowrap">Time</Th>
                  <Th className="whitespace-nowrap">Order</Th>
                  <Th className="whitespace-nowrap">Type</Th>
                  <Th className="whitespace-nowrap">Payment</Th>
                  <Th>Customer</Th>
                  <Th className="whitespace-nowrap text-right">Total</Th>
                  <Th className="whitespace-nowrap">Status</Th>
                  <Th className="w-px" />
                </tr>
              </thead>
              <tbody className="divide-y divide-sand">
                {day.orders.map((o) => (
                  <tr key={o.id} className="transition-colors hover:bg-bg/30">
                    <Td className="whitespace-nowrap tabular-nums text-body">{time(o.placedAt ?? o.createdAt)}</Td>
                    <Td className="whitespace-nowrap">
                      {/* The code is the handle staff already use, so it is
                          the link to everything else about the order. */}
                      <Link href={`/admin/orders/${o.id}`} className="font-medium text-primary underline-offset-2 hover:underline">
                        {o.code}
                      </Link>
                    </Td>
                    <Td className="capitalize text-body">{o.fulfilment}</Td>
                    {/* Cash is called out because it is money still to be
                        collected at the door, not a payment already taken. */}
                    <Td>
                      {o.paymentMethod === "cash"
                        ? <Badge tone="on">Cash</Badge>
                        : <span className="text-body">Card</span>}
                    </Td>
                    <Td className="text-body">{o.contactName ?? "—"}</Td>
                    <Td className="whitespace-nowrap text-right tabular-nums">{money(o.totalPence)}</Td>
                    <Td><Badge tone={TONE[o.status]}>{ORDER_STATUS_LABEL[o.status]}</Badge></Td>
                    <Td className="text-right">
                      <OrderActions order={{ id: o.id, locationId, status: o.status, fulfilment: o.fulfilment, totalPence: o.totalPence }} />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}
