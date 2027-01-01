import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Printer } from "lucide-react";

import { requireStaff } from "@/lib/auth/dal";
import { scopedLocationIds } from "@/lib/auth/scope";
import { getOrderAdmin, listOrderEvents } from "@/lib/repositories/orders";
import { ORDER_STATUS_LABEL } from "@/lib/ordering/constants";
import { money } from "@/lib/format";
import { DINE_IN_PAYMENT_LABEL } from "@/lib/ordering/dine-in";
import { PageHeader, Panel } from "@/components/admin/ui";
import { Badge } from "@/components/admin/primitives";
import { OrderActions } from "@/components/admin/orders/OrderActions";

const at = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const clock = (iso: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));

/** Event types the database records, in words a staff member would use. */
const EVENT_LABEL: Record<string, string> = {
  created: "Order placed",
  paid: "Payment taken",
  accepted: "Accepted",
  preparing: "In the kitchen",
  ready_for_collection: "Ready for collection",
  out_for_delivery: "Out for delivery",
  completed: "Completed",
  cancelled: "Cancelled",
  refunded: "Refunded",
  printed: "Ticket printed",
  notification_sent: "Customer notified",
};

function addressLines(address: Record<string, unknown> | null): string[] {
  if (!address) return [];
  const parts = ["line1", "line2", "city", "postcode"]
    .map((k) => (address[k] as string | null)?.trim())
    .filter((v): v is string => Boolean(v));
  return parts;
}

export default async function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, ctx] = await Promise.all([params, requireStaff()]);
  const order = await getOrderAdmin(id);
  if (!order) notFound();

  // getOrderAdmin reads through the user's client, so RLS already limits it
  // to the branches this login can see. This second check is for the case
  // where a service-role path ever feeds it, and costs nothing.
  const scope = scopedLocationIds(ctx);
  if (scope && !scope.includes(order.locationId)) notFound();

  const events = await listOrderEvents(order.id);
  const address = addressLines(order.deliveryAddress);
  const back = `/admin/orders/history?loc=${order.locationId}`;
  // Stored as a cash collection, and it is neither.
  const dineIn = order.source === "dine_in";

  // Everything that moved the total away from the sum of the dishes.
  const adjustments = [
    { label: "Delivery", pence: order.deliveryFeePence },
    { label: "Tip", pence: order.tipPence },
    { label: order.promoCode ? `Discount (${order.promoCode})` : "Discount", pence: -order.discountPence },
    { label: "Gift card", pence: -order.giftCardPence },
    {
      label: order.loyaltyPointsRedeemed ? `Points (${order.loyaltyPointsRedeemed})` : "Points",
      pence: -order.loyaltyRedeemPence,
    },
  ].filter((a) => a.pence !== 0);

  return (
    <>
      <PageHeader
        title={`Order ${order.code}`}
        description={`${order.placedAt ? at(order.placedAt) : at(order.createdAt)} · ${dineIn ? "dine-in" : order.fulfilment}`}
        actions={
          <div className="flex items-center gap-2">
            <Link
              href={back}
              className="inline-flex items-center gap-1.5 rounded-md border border-sand bg-surface px-3 py-2 text-sm text-body transition-colors hover:bg-sand/50 hover:text-text"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden /> All orders
            </Link>
            <Link
              href={`/admin/orders/print?loc=${order.locationId}`}
              className="inline-flex items-center gap-1.5 rounded-md border border-sand bg-surface px-3 py-2 text-sm text-body transition-colors hover:bg-sand/50 hover:text-text"
            >
              <Printer className="h-4 w-4" aria-hidden /> Printer
            </Link>
          </div>
        }
      />

      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Badge tone={order.status === "completed" ? "on" : order.status === "cancelled" || order.status === "refunded" ? "off" : "accent"}>
          {ORDER_STATUS_LABEL[order.status]}
        </Badge>
        {dineIn
          ? <Badge>Dine-in · {DINE_IN_PAYMENT_LABEL}</Badge>
          : order.paymentMethod === "cash"
            ? <Badge tone="on">Cash on {order.fulfilment === "delivery" ? "delivery" : "collection"}</Badge>
            : <Badge>Paid by card</Badge>}
        {order.scheduledFor && <span className="text-sm text-body">Scheduled for {at(order.scheduledFor)}</span>}
        <div className="ml-auto">
          <OrderActions
            order={{ id: order.id, locationId: order.locationId, status: order.status, fulfilment: order.fulfilment, totalPence: order.totalPence }}
          />
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr] lg:items-start">
        <Panel title="The order">
          <table className="w-full border-collapse text-sm">
            <tbody className="divide-y divide-sand">
              {order.items.map((line, i) => (
                <tr key={i} className="align-top">
                  <td className="px-5 py-3">
                    <span className="font-medium text-text">
                      {line.qty > 1 && <span className="tabular-nums text-body">{line.qty} × </span>}
                      {line.name}
                    </span>
                    {line.modifiers.length > 0 && (
                      <ul className="mt-0.5 text-xs text-body">
                        {line.modifiers.map((m, j) => (
                          <li key={j}>
                            {m.name}
                            {m.pricePence ? ` (${money(m.pricePence)})` : ""}
                          </li>
                        ))}
                      </ul>
                    )}
                    {line.notes && <p className="mt-0.5 text-xs italic text-primary">“{line.notes}”</p>}
                  </td>
                  <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-text">{money(line.lineTotalPence)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-sand">
              <tr>
                <td className="px-5 pt-3 text-body">Dishes</td>
                <td className="px-5 pt-3 text-right tabular-nums text-body">{money(order.subtotalPence)}</td>
              </tr>
              {adjustments.map((a) => (
                <tr key={a.label}>
                  <td className="px-5 py-1 text-body">{a.label}</td>
                  <td className="px-5 py-1 text-right tabular-nums text-body">
                    {a.pence < 0 ? `−${money(Math.abs(a.pence))}` : money(a.pence)}
                  </td>
                </tr>
              ))}
              <tr className="border-t border-sand">
                <td className="px-5 py-3 font-semibold text-text">Total</td>
                <td className="px-5 py-3 text-right text-lg font-semibold tabular-nums text-text">{money(order.totalPence)}</td>
              </tr>
            </tfoot>
          </table>

          {order.notes && (
            <div className="border-t border-sand px-5 py-3">
              <p className="text-xs font-medium uppercase tracking-wider text-body/70">Note from the customer</p>
              <p className="mt-1 text-sm italic text-text">“{order.notes}”</p>
            </div>
          )}
        </Panel>

        <div className="flex flex-col gap-6">
          <Panel title="Customer">
            <dl className="divide-y divide-sand text-sm">
              <Row term="Name" detail={order.contactName ?? "Guest"} />
              {order.contactPhone && (
                <Row term="Phone" detail={<a href={`tel:${order.contactPhone}`} className="text-primary hover:underline">{order.contactPhone}</a>} />
              )}
              {order.contactEmail && (
                <Row term="Email" detail={<a href={`mailto:${order.contactEmail}`} className="break-all text-primary hover:underline">{order.contactEmail}</a>} />
              )}
              {address.length > 0 && (
                <Row
                  term="Address"
                  detail={<span className="whitespace-pre-line">{address.join("\n")}</span>}
                />
              )}
            </dl>
          </Panel>

          <Panel title="Payment">
            <dl className="divide-y divide-sand text-sm">
              <Row term="Method" detail={dineIn ? DINE_IN_PAYMENT_LABEL : order.paymentMethod === "cash" ? "Cash" : "Card"} />
              {order.payment?.cardLast4 && (
                <Row term="Card" detail={`${order.payment.cardBrand ?? "Card"} ending ${order.payment.cardLast4}`} />
              )}
              {/* A table's payment row says "succeeded" before any money has changed hands. */}
              {!dineIn && order.payment?.status && <Row term="State" detail={order.payment.status} />}
              {dineIn ? (
                <div className="px-5 py-3 text-sm text-body">
                  {money(order.totalPence)} is settled at the till. How the table paid is not recorded.
                </div>
              ) : order.paymentMethod === "cash" && (
                <div className="px-5 py-3 text-sm text-[#8a2208]">
                  {money(order.totalPence)} to be collected on {order.fulfilment === "delivery" ? "delivery" : "collection"}.
                </div>
              )}
            </dl>
          </Panel>

          <Panel title="What happened" description={events.length === 0 ? undefined : `${events.length} recorded`}>
            {events.length === 0 ? (
              <p className="px-5 py-5 text-sm text-body">
                Nothing recorded. Events are written from the point an order is placed, so older orders have none.
              </p>
            ) : (
              <ol className="divide-y divide-sand text-sm">
                {events.map((e, i) => (
                  <li key={i} className="flex items-baseline gap-3 px-5 py-2.5">
                    <span className="shrink-0 tabular-nums text-body">{clock(e.at)}</span>
                    <span className="text-text">{EVENT_LABEL[e.type] ?? e.type.replace(/_/g, " ")}</span>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}

function Row({ term, detail }: { term: string; detail: React.ReactNode }) {
  return (
    <div className="flex gap-4 px-5 py-2.5">
      <dt className="w-20 shrink-0 text-body">{term}</dt>
      <dd className="min-w-0 flex-1 text-text">{detail}</dd>
    </div>
  );
}
