import "server-only";

import { getServiceClient } from "@/lib/supabase/clients";
import { enqueueEmail } from "@/lib/notifications/outbox";
import { ORDER_STATUS_LABEL, type OrderStatus } from "./constants";
import type { ReservationEmailPayload, TemplateId } from "@/lib/email/templates";

import { money, siteUrl } from "@/lib/format";

/**
 * Build an order email payload and enqueue it. Loads the order + items +
 * location with the service client (orders aren't readable via RLS for the
 * outbox worker). `status` lets the cancelled template distinguish refunds.
 */
/**
 * Which status change tells the customer something worth an email.
 *
 * Shared, because both the admin panel and the Sunmi terminal move orders
 * along and a customer should not get an email only when staff happen to use
 * the website. Statuses not listed here are internal.
 */
export const STATUS_EMAIL: Partial<Record<OrderStatus, TemplateId>> = {
  accepted: "order_accepted",
  ready_for_collection: "order_ready_collection",
  out_for_delivery: "order_out_for_delivery",
  cancelled: "order_cancelled",
};

export async function enqueueOrderEmail(
  orderId: string,
  template: TemplateId,
  extra?: Partial<ReservationEmailPayload>,
  toOverride?: string,
): Promise<void> {
  const supabase = getServiceClient();
  if (!supabase) return;

  const { data } = await supabase
    .from("orders")
    .select(
      "code, fulfilment, status, total_pence, prep_time_min, contact_name, contact_email, contact_phone, notes, track_token, delivery_address, placed_at, scheduled_for, order_items(name, qty), payments(method), locations(name)",
    )
    .eq("id", orderId)
    .maybeSingle();
  if (!data) return;
  const recipient = toOverride ?? (data.contact_email as string | null);
  if (!recipient) return;

  const loc = data.locations as { name: string } | { name: string }[] | null;
  const locationName = (Array.isArray(loc) ? loc[0]?.name : loc?.name) ?? "Bombay Bicycle Chef";
  const items = (data.order_items as { name: string; qty: number }[] | null) ?? [];
  const prep = data.prep_time_min as number | null;

  const payload: ReservationEmailPayload = {
    guestName: (data.contact_name as string) ?? undefined,
    locationName,
    code: data.code as string,
    fulfilment: data.fulfilment as string,
    deliveryAddressLabel: addressLine(data.delivery_address as Record<string, string> | null),
    etaLabel: prep ? `about ${prep} minutes` : undefined,
    totalLabel: money(data.total_pence as number),
    // The customer's phone and their note were never sent, so staff reading
    // the alert could not ring about a delivery and never saw "no doorbell".
    guestPhone: (data.contact_phone as string | null) ?? undefined,
    orderNotes: (data.notes as string | null) ?? undefined,
    itemsSummary: items.map((i) => `${i.qty}× ${i.name}`).join(", "),
    trackUrl: `${siteUrl()}/order/track/${data.track_token as string}`,
    statusLabel: ORDER_STATUS_LABEL[data.status as OrderStatus],
    // Status 'paid' means 'placed', not 'money received'. Without this every
    // message about a cash order read as though it had already been paid for.
    isCash: payRows(data.payments).some((r) => r.method === "cash"),
    // Both times, for the staff alert. Only that template prints them; the
    // customer's own emails are unchanged.
    placedLabel: stamp((data.placed_at as string | null) ?? null),
    scheduledLabel: stamp((data.scheduled_for as string | null) ?? null),
    ...extra,
  };

  await enqueueEmail({ template, to: recipient, toName: payload.guestName, payload, orderId });
}

/** Supabase returns a joined row as an object or an array depending on the join. */
function payRows(p: unknown): { method?: string | null }[] {
  if (!p) return [];
  return (Array.isArray(p) ? p : [p]) as { method?: string | null }[];
}

/** One-line delivery address for an email, or undefined when there isn't one. */
function addressLine(a: Record<string, string> | null): string | undefined {
  if (!a) return undefined;
  const parts = [a.line1, a.line2, a.city, a.postcode].filter((v) => v && v.trim());
  return parts.length ? parts.join(", ") : undefined;
}

/**
 * A timestamp as the kitchen reads it: London, day and time, no year.
 *
 * London rather than UTC because the server runs in UTC and the kitchen does
 * not — a 15:00 slot in June would otherwise print as 14:00 on the alert.
 */
function stamp(iso: string | null): string | undefined {
  if (!iso) return undefined;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return undefined;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
}
