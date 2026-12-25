import "server-only";

/**
 * Transactional email templates for reservations. `renderTemplate` turns a
 * template id + payload (stored on the notifications outbox row) into a
 * subject/html/text triple, so the dispatcher is template-agnostic.
 */

export type ReservationEmailPayload = {
  guestName?: string;
  /** The guest's or customer's phone. On an order it is how staff ring about a delivery. */
  guestPhone?: string;
  locationName?: string;
  dateLabel?: string;
  timeLabel?: string;
  partySize?: number;
  experienceLabel?: string;
  occasionLabel?: string;
  reference?: string;
  manageUrl?: string;
  /** "Add to Google Calendar" deep link. */
  calendarGoogleUrl?: string;
  /** Downloadable .ics link (Apple/Outlook, mobile calendars). */
  calendarIcsUrl?: string;
  reason?: string;
  /** admin alert summary line */
  adminSummary?: string;
  // Order fields (Phase 3)
  code?: string;
  fulfilment?: string;
  /** Where a delivery is going, one line. Absent on collection orders. */
  deliveryAddressLabel?: string;
  etaLabel?: string;
  totalLabel?: string;
  /** Anything the customer typed with the order. */
  orderNotes?: string;
  /**
   * Cash on collection or delivery — the money has NOT been taken.
   *
   * Order status "paid" means "placed, cook it", and every message built from
   * it read as though the customer had already paid. Whoever hands the food
   * over has to know to collect.
   */
  isCash?: boolean;
  /**
   * When the order was placed, and the slot it is wanted for — staff only.
   *
   * The two come apart badly on a day like Christmas, when the kitchen opens
   * at noon and no driver goes out before three: an order can arrive hours
   * before it is wanted. Without both times on the alert, "new order" reads
   * as "cook it now".
   *
   * `scheduledLabel` is absent on an ASAP order, which is most of them.
   */
  placedLabel?: string;
  scheduledLabel?: string;
  itemsSummary?: string;
  trackUrl?: string;
  statusLabel?: string;
  // Marketing fields (Phase 6)
  campaignSubject?: string;
  bodyText?: string;
  unsubscribeUrl?: string;
  ctaUrl?: string;
  /** Campaign hero image (an https URL, uploaded or pasted in admin). */
  imageUrl?: string;
  /** Label for the campaign's call-to-action button. */
  ctaLabel?: string;
  // Gift card (Phase 8)
  fromName?: string;
};

export type TemplateId =
  | "reservation_confirmation"
  | "reservation_reminder"
  | "reservation_cancellation"
  | "reservation_modification"
  | "waitlist_joined"
  | "admin_new_reservation"
  | "order_confirmation"
  | "order_accepted"
  | "order_ready_collection"
  | "order_out_for_delivery"
  | "order_cancelled"
  | "admin_new_order"
  | "loyalty_birthday"
  | "marketing_welcome"
  | "abandoned_cart"
  | "marketing_campaign"
  | "gift_card_delivery";

const INK = "#2B221D";
const GOLD = "#B08A3E";
const PAPER = "#F6F2EA";
const MUTED = "#5A524B";
const MAROON = "#5D0925";

function shell(title: string, bodyHtml: string): string {
  return `<!doctype html><html><body style="margin:0;background:${PAPER};font-family:Georgia,'Times New Roman',serif;color:${INK};">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAPER};padding:36px 12px;">
    <tr><td align="center">
      <table role="presentation" width="540" cellpadding="0" cellspacing="0" style="max-width:540px;background:#ffffff;border:1px solid rgba(43,34,29,0.1);">
        <tr><td style="height:4px;background:${MAROON};font-size:0;line-height:0;">&nbsp;</td></tr>
        <tr><td align="center" style="padding:34px 36px 26px;border-bottom:1px solid rgba(43,34,29,0.08);">
          <div style="font-size:23px;letter-spacing:1px;color:${INK};">Bombay Bicycle Chef</div>
          <table role="presentation" cellpadding="0" cellspacing="0" style="margin:12px auto 0;"><tr>
            <td style="width:28px;height:1px;background:rgba(176,138,62,0.5);font-size:0;">&nbsp;</td>
            <td style="padding:0 10px;font-family:Arial,sans-serif;font-size:11px;letter-spacing:3px;text-transform:uppercase;color:${GOLD};white-space:nowrap;">${title}</td>
            <td style="width:28px;height:1px;background:rgba(176,138,62,0.5);font-size:0;">&nbsp;</td>
          </tr></table>
        </td></tr>
        <tr><td style="padding:32px 36px;">${bodyHtml}</td></tr>
        <tr><td align="center" style="padding:22px 36px;border-top:1px solid rgba(43,34,29,0.08);background:rgba(246,242,234,0.6);">
          <div style="font-family:Arial,sans-serif;font-size:11px;letter-spacing:1px;color:${MUTED};">Bombay Bicycle Chef · Balham · Battersea · Kilburn</div>
          <div style="font-family:Arial,sans-serif;font-size:11px;color:${MUTED};margin-top:6px;"><a href="mailto:info@bombaybicyclechef.com" style="color:${MUTED};">info@bombaybicyclechef.com</a></div>
        </td></tr>
      </table>
    </td></tr>
  </table></body></html>`;
}

/** Big centred date/time/party hero for reservation emails. */
function reservationHero(p: ReservationEmailPayload): string {
  if (!p.dateLabel && !p.timeLabel) return "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:22px 0;background:${PAPER};border:1px solid rgba(176,138,62,0.35);">
    <tr><td align="center" style="padding:22px 24px;">
      <div style="font-size:24px;line-height:1.3;color:${INK};">${p.dateLabel ?? ""}</div>
      <div style="font-size:19px;color:${MAROON};margin-top:4px;">${p.timeLabel ?? ""}${p.partySize ? ` · ${p.partySize} ${p.partySize === 1 ? "guest" : "guests"}` : ""}</div>
      ${p.locationName ? `<div style="font-family:Arial,sans-serif;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:${GOLD};margin-top:10px;">${p.locationName}</div>` : ""}
    </td></tr>
  </table>`;
}

/** Manage + add-to-calendar actions for reservation emails. */
function reservationActions(p: ReservationEmailPayload): string {
  const parts: string[] = [];
  if (p.manageUrl) parts.push(button(p.manageUrl, "Manage booking"));
  if (p.calendarGoogleUrl) {
    parts.push(
      `<a href="${p.calendarGoogleUrl}" style="display:inline-block;background:${MAROON};color:${PAPER};text-decoration:none;font-family:Arial,sans-serif;font-size:12px;letter-spacing:1.5px;text-transform:uppercase;padding:14px 28px;margin-top:8px;">Add to Google Calendar</a>`,
    );
  }
  const row = parts.length
    ? `<table role="presentation" cellpadding="0" cellspacing="0"><tr>${parts.map((b) => `<td style="padding-right:10px;">${b}</td>`).join("")}</tr></table>`
    : "";
  const ics = p.calendarIcsUrl
    ? `<p style="font-family:Arial,sans-serif;font-size:12px;color:${MUTED};margin-top:12px;">On iPhone or Outlook? <a href="${p.calendarIcsUrl}" style="color:${MAROON};">Add to your calendar (.ics)</a></p>`
    : "";
  return `${row}${ics}`;
}

function detailRows(p: ReservationEmailPayload): string {
  const row = (k: string, v?: string | number) =>
    v == null || v === ""
      ? ""
      : `<tr><td style="font-family:Arial,sans-serif;font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:${GOLD};padding:6px 0;width:120px;">${k}</td><td style="font-size:16px;padding:6px 0;">${v}</td></tr>`;
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:16px 0;">
    ${row("Location", p.locationName)}
    ${row("Date", p.dateLabel)}
    ${row("Time", p.timeLabel)}
    ${row("Guests", p.partySize)}
    ${row("Experience", p.experienceLabel)}
    ${row("Occasion", p.occasionLabel)}
    ${row("Reference", p.reference)}
  </table>`;
}

function button(url: string, label: string): string {
  return `<a href="${url}" style="display:inline-block;background:${INK};color:${PAPER};text-decoration:none;font-family:Arial,sans-serif;font-size:12px;letter-spacing:1.5px;text-transform:uppercase;padding:14px 28px;margin-top:8px;">${label}</a>`;
}

function textLines(p: ReservationEmailPayload): string {
  return [
    p.locationName && `Location: ${p.locationName}`,
    p.dateLabel && `Date: ${p.dateLabel}`,
    p.timeLabel && `Time: ${p.timeLabel}`,
    p.partySize && `Guests: ${p.partySize}`,
    p.experienceLabel && `Experience: ${p.experienceLabel}`,
    p.occasionLabel && `Occasion: ${p.occasionLabel}`,
    p.reference && `Reference: ${p.reference}`,
  ]
    .filter(Boolean)
    .join("\n");
}

function orderRows(p: ReservationEmailPayload): string {
  const row = (k: string, v?: string | number) =>
    v == null || v === ""
      ? ""
      : `<tr><td style="font-family:Arial,sans-serif;font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:${GOLD};padding:6px 0;width:120px;">${k}</td><td style="font-size:16px;padding:6px 0;">${v}</td></tr>`;
  // NOTE: everything below is inside a template literal, so a // comment in
  // there is not a comment — it is printed. Two lines of my own explaining
  // the address row went out in every confirmation email as body text, read
  // by customers, until somebody noticed. Keep remarks out here.
  //
  // The address is shown because a customer checking their confirmation wants
  // to see where it is going; a mistyped address is caught here or not at all.
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:16px 0;">
    ${row("Order", p.code)}
    ${row("Location", p.locationName)}
    ${row(p.fulfilment === "delivery" ? "Delivery to" : "Collection", p.fulfilment === "delivery" ? (p.deliveryAddressLabel || "Your address") : "From the restaurant")}
    ${row("Phone", p.guestPhone)}
    ${row("Estimated", p.etaLabel)}
    ${row("Total", p.totalLabel)}
  </table>
  ${p.itemsSummary ? `<p style="font-family:Arial,sans-serif;font-size:13px;color:${MUTED};line-height:1.7;">${p.itemsSummary}</p>` : ""}
  ${p.orderNotes ? `<p style="font-family:Arial,sans-serif;font-size:13px;color:${INK};line-height:1.7;"><strong>Your note:</strong> ${p.orderNotes}</p>` : ""}`;
}

function orderText(p: ReservationEmailPayload): string {
  return [
    p.code && `Order: ${p.code}`,
    p.locationName && `Location: ${p.locationName}`,
    p.fulfilment && `Fulfilment: ${p.fulfilment}`,
    p.etaLabel && `Estimated: ${p.etaLabel}`,
    p.guestPhone && `Phone: ${p.guestPhone}`,
    p.totalLabel && `Total: ${p.totalLabel}`,
    p.itemsSummary && `\n${p.itemsSummary}`,
    p.orderNotes && `\nNote: ${p.orderNotes}`,
  ]
    .filter(Boolean)
    .join("\n");
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Copy of the payload with every string value HTML-escaped (all fields are plain text). */
function escapePayload(p: ReservationEmailPayload): ReservationEmailPayload {
  return Object.fromEntries(
    Object.entries(p).map(([k, v]) => [k, typeof v === "string" ? escapeHtml(v) : v]),
  ) as ReservationEmailPayload;
}

/**
 * Render an email. Payload values include customer-typed text (names, gift-card
 * messages, cancellation reasons), so the HTML body is rendered from an
 * HTML-escaped copy — nobody can inject links, images or markup into an email
 * (e.g. the staff new-order alert or a gift card sent to someone else). The
 * subject and plain-text body are rendered from the raw values.
 */
export function renderTemplate(
  template: TemplateId,
  p: ReservationEmailPayload,
): { subject: string; html: string; text: string } {
  const { subject, text } = renderInner(template, p);
  const { html } = renderInner(template, escapePayload(p));
  return { subject, html, text };
}

function renderInner(
  template: TemplateId,
  p: ReservationEmailPayload,
): { subject: string; html: string; text: string } {
  const hi = p.guestName ? `Dear ${p.guestName},` : "Hello,";
  // The HTML "Manage booking" button is rendered by reservationActions(); only
  // the plain-text line is still built here.
  const manageText = p.manageUrl ? `\nManage your booking: ${p.manageUrl}` : "";

  switch (template) {
    case "reservation_confirmation":
      return {
        subject: `Your table at Bombay Bicycle Chef${p.locationName ? ` — ${p.locationName}` : ""}`,
        html: shell(
          "Reservation confirmed",
          `<p style="font-size:16px;line-height:1.7;">${hi}</p>
           <p style="font-size:16px;line-height:1.7;">Your table is confirmed. We can't wait to welcome you.</p>
           ${reservationHero(p)}
           ${detailRows(p)}
           ${reservationActions(p)}
           <p style="font-family:Arial,sans-serif;font-size:12px;color:${MUTED};line-height:1.7;margin-top:20px;">Need to change or cancel? Use the manage link above any time.</p>`,
        ),
        text: `${hi}\n\nYour table is confirmed.\n\n${textLines(p)}${manageText}${p.calendarIcsUrl ? `\nAdd to calendar: ${p.calendarIcsUrl}` : ""}\n\n— Bombay Bicycle Chef`,
      };

    case "reservation_reminder":
      return {
        subject: `Reminder: your table tomorrow${p.timeLabel ? ` at ${p.timeLabel}` : ""}`,
        html: shell(
          "A gentle reminder",
          `<p style="font-size:16px;line-height:1.7;">${hi}</p>
           <p style="font-size:16px;line-height:1.7;">Looking forward to seeing you soon.</p>
           ${reservationHero(p)}${detailRows(p)}${reservationActions(p)}`,
        ),
        text: `${hi}\n\nA reminder of your upcoming booking.\n\n${textLines(p)}${manageText}\n\n— Bombay Bicycle Chef`,
      };

    case "reservation_modification":
      return {
        subject: `Your booking has been updated${p.locationName ? ` — ${p.locationName}` : ""}`,
        html: shell(
          "Booking updated",
          `<p style="font-size:16px;line-height:1.7;">${hi}</p>
           <p style="font-size:16px;line-height:1.7;">Your reservation has been updated. The new details:</p>
           ${reservationHero(p)}${detailRows(p)}${reservationActions(p)}`,
        ),
        text: `${hi}\n\nYour reservation has been updated.\n\n${textLines(p)}${manageText}\n\n— Bombay Bicycle Chef`,
      };

    case "reservation_cancellation":
      return {
        subject: `Your booking has been cancelled`,
        html: shell(
          "Booking cancelled",
          `<p style="font-size:16px;line-height:1.7;">${hi}</p>
           <p style="font-size:16px;line-height:1.7;">Your reservation has been cancelled.${p.reason ? ` (${p.reason})` : ""} We hope to welcome you another time.</p>
           ${detailRows(p)}`,
        ),
        text: `${hi}\n\nYour reservation has been cancelled.${p.reason ? ` (${p.reason})` : ""}\n\n${textLines(p)}\n\n— Bombay Bicycle Chef`,
      };

    case "waitlist_joined":
      return {
        subject: `You're on the waitlist${p.locationName ? ` — ${p.locationName}` : ""}`,
        html: shell(
          "On the waitlist",
          `<p style="font-size:16px;line-height:1.7;">${hi}</p>
           <p style="font-size:16px;line-height:1.7;">That time is fully booked, but you're on the waitlist. We'll email you the moment a table opens.</p>
           ${detailRows(p)}`,
        ),
        text: `${hi}\n\nYou're on the waitlist. We'll be in touch if a table opens.\n\n${textLines(p)}\n\n— Bombay Bicycle Chef`,
      };

    case "admin_new_reservation":
      return {
        subject: `New reservation${p.locationName ? ` — ${p.locationName}` : ""}: ${p.adminSummary ?? ""}`,
        html: shell(
          "New reservation",
          `<p style="font-size:16px;line-height:1.7;">A new booking has come in.</p>${detailRows(p)}
           <p style="font-family:Arial,sans-serif;font-size:12px;color:${MUTED};">${p.guestName ?? ""}</p>
           ${p.guestPhone ? `<p style="font-family:Arial,sans-serif;font-size:14px;color:${INK};">Mobile: <a href="tel:${p.guestPhone.replace(/[^\d+]/g, "")}" style="color:${MAROON};">${p.guestPhone}</a></p>` : ""}`,
        ),
        text: `New reservation.\n\n${textLines(p)}\n${p.guestName ?? ""}${p.guestPhone ? `\nMobile: ${p.guestPhone}` : ""}`,
      };

    case "order_confirmation": {
      const track = p.trackUrl ? button(p.trackUrl, "Track your order") : "";
      // A cash customer needs telling what to have ready, and the old wording
      // ("your order is confirmed") let them assume they had already paid.
      const payLine = p.isCash
        ? `<p style="font-size:16px;line-height:1.7;">Please have <strong>${p.totalLabel ?? "the total"}</strong> in cash ready ${p.fulfilment === "delivery" ? "for the driver" : "when you collect"}.</p>`
        : "";
      const payText = p.isCash
        ? `\n\nPlease have ${p.totalLabel ?? "the total"} in cash ready ${p.fulfilment === "delivery" ? "for the driver" : "when you collect"}.`
        : "";
      return {
        subject: `Order ${p.code ?? ""} confirmed — Bombay Bicycle Chef`,
        html: shell(
          "Order confirmed",
          `<p style="font-size:16px;line-height:1.7;">${hi}</p>
           <p style="font-size:16px;line-height:1.7;">Thank you — your order is confirmed and we've started preparing it.</p>
           ${payLine}${orderRows(p)}<p style="margin-top:8px;">${track}</p>`,
        ),
        text: `${hi}\n\nYour order is confirmed.${payText}\n\n${orderText(p)}${p.trackUrl ? `\n\nTrack: ${p.trackUrl}` : ""}\n\n— Bombay Bicycle Chef`,
      };
    }

    case "order_accepted":
      return {
        subject: `Order ${p.code ?? ""} accepted`,
        html: shell(
          "Order accepted",
          `<p style="font-size:16px;line-height:1.7;">${hi}</p>
           <p style="font-size:16px;line-height:1.7;">Good news — the kitchen has accepted your order.${p.etaLabel ? ` Estimated ${p.fulfilment === "delivery" ? "delivery" : "collection"}: <strong>${p.etaLabel}</strong>.` : ""}</p>
           ${orderRows(p)}`,
        ),
        text: `${hi}\n\nYour order has been accepted.\n\n${orderText(p)}\n\n— Bombay Bicycle Chef`,
      };

    case "order_ready_collection":
      return {
        subject: `Order ${p.code ?? ""} is ready to collect`,
        html: shell(
          "Ready for collection",
          `<p style="font-size:16px;line-height:1.7;">${hi}</p>
           <p style="font-size:16px;line-height:1.7;">Your order is ready and waiting${p.locationName ? ` at ${p.locationName}` : ""}. See you soon.</p>
           ${orderRows(p)}`,
        ),
        text: `${hi}\n\nYour order is ready to collect.\n\n${orderText(p)}\n\n— Bombay Bicycle Chef`,
      };

    case "order_out_for_delivery":
      return {
        subject: `Order ${p.code ?? ""} is on its way`,
        html: shell(
          "Out for delivery",
          `<p style="font-size:16px;line-height:1.7;">${hi}</p>
           <p style="font-size:16px;line-height:1.7;">Your order is out for delivery${p.etaLabel ? ` and should arrive around <strong>${p.etaLabel}</strong>` : ""}.</p>
           ${orderRows(p)}`,
        ),
        text: `${hi}\n\nYour order is out for delivery.\n\n${orderText(p)}\n\n— Bombay Bicycle Chef`,
      };

    case "order_cancelled":
      return {
        subject: `Order ${p.code ?? ""} ${p.statusLabel === "Refunded" ? "refunded" : "cancelled"}`,
        html: shell(
          p.statusLabel === "Refunded" ? "Order refunded" : "Order cancelled",
          `<p style="font-size:16px;line-height:1.7;">${hi}</p>
           <p style="font-size:16px;line-height:1.7;">Your order has been ${p.statusLabel === "Refunded" ? "refunded" : "cancelled"}.${p.reason ? ` (${p.reason})` : ""}${p.statusLabel === "Refunded" ? " Any payment will be returned to your card." : ""}</p>
           ${orderRows(p)}`,
        ),
        text: `${hi}\n\nYour order has been ${p.statusLabel === "Refunded" ? "refunded" : "cancelled"}.${p.reason ? ` (${p.reason})` : ""}\n\n${orderText(p)}\n\n— Bombay Bicycle Chef`,
      };

    case "admin_new_order": {
      // "A new paid order" went out for cash orders too, because the order
      // status is "paid" either way. Whoever reads this has to know whether
      // there is money to collect at the door.
      const lead = p.isCash
        ? `A new order has come in. <strong>Cash on ${p.fulfilment === "delivery" ? "delivery" : "collection"} — collect ${p.totalLabel ?? "the total"}.</strong>`
        : "A new paid order has come in.";
      const leadText = p.isCash
        ? `New order — CASH on ${p.fulfilment === "delivery" ? "delivery" : "collection"}. Collect ${p.totalLabel ?? "the total"}.`
        : "New paid order.";

      // An order placed hours before its slot is the normal case on a day
      // with a late opening, and "new order" alone reads as "cook it now".
      // The slot leads, because it is the one that decides when to start.
      const wanted = p.scheduledLabel ? `Wanted for <strong>${p.scheduledLabel}</strong>` : "Wanted <strong>as soon as possible</strong>";
      const wantedText = p.scheduledLabel ? `Wanted for: ${p.scheduledLabel}` : "Wanted: as soon as possible";
      const times = `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:16px 0;">
    <tr><td style="font-family:Arial,sans-serif;font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:${GOLD};padding:6px 0;width:120px;">Wanted</td><td style="font-size:16px;padding:6px 0;">${p.scheduledLabel ?? "As soon as possible"}</td></tr>
    ${p.placedLabel ? `<tr><td style="font-family:Arial,sans-serif;font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:${GOLD};padding:6px 0;width:120px;">Placed</td><td style="font-size:16px;padding:6px 0;">${p.placedLabel}</td></tr>` : ""}
  </table>`;

      return {
        // The slot goes in the subject too: a scheduled order read on a phone
        // mid-service is judged from the subject line alone.
        subject: `${p.isCash ? "CASH " : ""}New ${p.fulfilment ?? ""} order ${p.code ?? ""}${p.scheduledLabel ? ` — for ${p.scheduledLabel}` : ""}${p.locationName ? ` — ${p.locationName}` : ""}`,
        html: shell(
          "New order",
          `<p style="font-size:16px;line-height:1.7;">${lead} ${wanted}.</p>${times}${orderRows(p)}<p style="font-family:Arial,sans-serif;font-size:12px;color:${MUTED};">${p.guestName ?? ""}</p>`,
        ),
        text: `${leadText}\n${wantedText}${p.placedLabel ? `\nPlaced: ${p.placedLabel}` : ""}\n\n${orderText(p)}\n${p.guestName ?? ""}`,
      };
    }

    case "loyalty_birthday":
      return {
        subject: "Happy Birthday from Bombay Bicycle Chef",
        html: shell(
          "Happy Birthday",
          `<p style="font-size:16px;line-height:1.7;">${hi}</p>
           <p style="font-size:16px;line-height:1.7;">Wishing you a very happy birthday. Here's a little gift from us — <strong>10% off</strong> your next order or table.</p>
           <p style="font-size:16px;line-height:1.7;">Use code <strong style="letter-spacing:1px;">${p.code ?? ""}</strong> at checkout. Valid for 30 days.</p>`,
        ),
        text: `${hi}\n\nHappy birthday! Enjoy 10% off your next order with code ${p.code ?? ""} (valid 30 days).\n\n— Bombay Bicycle Chef`,
      };

    case "marketing_welcome":
      return {
        subject: "Welcome to Bombay Bicycle Chef",
        html: shell(
          "Welcome",
          `<p style="font-size:16px;line-height:1.7;">${hi}</p>
           <p style="font-size:16px;line-height:1.7;">Thank you for joining us. We'll share the occasional story from our kitchens, new dishes, and a few things worth coming in for — nothing more.</p>
           ${p.code ? `<p style="font-size:16px;line-height:1.7;">To start you off, <strong>10% off your first order</strong>. Use code <strong style="letter-spacing:1px;">${p.code}</strong> at checkout — valid for 30 days.</p>` : ""}
           ${p.ctaUrl ? `<p style="margin-top:8px;">${button(p.ctaUrl, p.code ? "Order now" : "Explore the menu")}</p>` : ""}
           ${unsub(p.unsubscribeUrl)}`,
        ),
        text: `${hi}\n\nThank you for joining us at Bombay Bicycle Chef.${p.code ? `\n\nTo start you off, 10% off your first order: use code ${p.code} at checkout, valid for 30 days.` : ""}${p.unsubscribeUrl ? `\n\nUnsubscribe: ${p.unsubscribeUrl}` : ""}`,
      };

    case "abandoned_cart":
      return {
        subject: "You left something in your basket",
        html: shell(
          "Still hungry?",
          `<p style="font-size:16px;line-height:1.7;">${hi}</p>
           <p style="font-size:16px;line-height:1.7;">Your order${p.locationName ? ` from ${p.locationName}` : ""} is still waiting. Pick up where you left off.</p>
           ${p.itemsSummary ? `<p style="font-family:Arial,sans-serif;font-size:13px;color:${MUTED};">${p.itemsSummary}</p>` : ""}
           ${p.ctaUrl ? `<p style="margin-top:8px;">${button(p.ctaUrl, "Complete your order")}</p>` : ""}
           ${unsub(p.unsubscribeUrl)}`,
        ),
        text: `${hi}\n\nYour order is still waiting.${p.ctaUrl ? `\n\nComplete it: ${p.ctaUrl}` : ""}${p.unsubscribeUrl ? `\n\nUnsubscribe: ${p.unsubscribeUrl}` : ""}`,
      };

    case "gift_card_delivery":
      return {
        subject: `${p.fromName ? `${p.fromName} sent you` : "You've received"} a Bombay Bicycle Chef gift card`,
        html: shell(
          "A gift for you",
          `<p style="font-size:16px;line-height:1.7;">${p.guestName ? `Dear ${p.guestName},` : "Hello,"}</p>
           <p style="font-size:16px;line-height:1.7;">${p.fromName ? `${p.fromName} has` : "You've been"} sent you a gift card worth <strong>${p.totalLabel ?? ""}</strong> to spend at Bombay Bicycle Chef.</p>
           ${p.bodyText ? `<p style="font-size:16px;line-height:1.7;font-style:italic;color:${MUTED};">“${p.bodyText}”</p>` : ""}
           <table role="presentation" cellpadding="0" cellspacing="0" style="margin:18px 0;border:1px solid ${GOLD};border-radius:8px;">
             <tr><td style="padding:18px 24px;text-align:center;">
               <div style="font-family:Arial,sans-serif;font-size:11px;letter-spacing:2px;text-transform:uppercase;color:${GOLD};">Gift card code</div>
               <div style="font-size:22px;letter-spacing:2px;margin-top:6px;">${p.code ?? ""}</div>
             </td></tr>
           </table>
           <p style="font-size:14px;line-height:1.7;color:${MUTED};">Redeem the code at checkout when ordering online. ${p.ctaUrl ? "" : ""}</p>
           ${p.ctaUrl ? `<p style="margin-top:8px;">${button(p.ctaUrl, "View & print your card")}</p>` : ""}`,
        ),
        text: `${p.guestName ? `Dear ${p.guestName},` : "Hello,"}\n\n${p.fromName ? `${p.fromName} has` : "You've been"} sent you a Bombay Bicycle Chef gift card worth ${p.totalLabel ?? ""}.\n${p.bodyText ? `\n"${p.bodyText}"\n` : ""}\nCode: ${p.code ?? ""}\n${p.ctaUrl ? `View/print: ${p.ctaUrl}\n` : ""}\nRedeem it at checkout when ordering online.`,
      };

    case "marketing_campaign": {
      const paras = (p.bodyText ?? "")
        .split(/\n{2,}/)
        .map((para) => `<p style="font-size:16px;line-height:1.7;">${para.replace(/\n/g, "<br/>")}</p>`)
        .join("");
        // A hero photograph, full width of the card. width is set because Outlook
        // ignores CSS sizing, and max-width keeps it from overflowing on a phone.
        const hero = p.imageUrl
          ? `<img src="${p.imageUrl}" alt="" width="540" style="display:block;width:100%;max-width:540px;height:auto;margin:0 0 22px;" />`
          : "";
        const cta = p.ctaUrl ? `<p style="margin-top:18px;">${button(p.ctaUrl, p.ctaLabel || "Find out more")}</p>` : "";
      return {
        subject: p.campaignSubject ?? "Bombay Bicycle Chef",
        html: shell(p.campaignSubject ?? "Bombay Bicycle Chef", `${hero}${paras}${cta}${unsub(p.unsubscribeUrl)}`),
        text: `${p.bodyText ?? ""}${p.ctaUrl ? `

${p.ctaLabel || "Find out more"}: ${p.ctaUrl}` : ""}${p.unsubscribeUrl ? `\n\nUnsubscribe: ${p.unsubscribeUrl}` : ""}`,
      };
    }
  }
}

/** Unsubscribe footer for marketing emails (PECR/GDPR). */
function unsub(url?: string): string {
  if (!url) return "";
  return `<p style="font-family:Arial,sans-serif;font-size:11px;color:${MUTED};margin-top:24px;border-top:1px solid rgba(43,34,29,0.08);padding-top:14px;">You're receiving this because you opted in to news from Bombay Bicycle Chef. <a href="${url}" style="color:${MUTED};">Unsubscribe</a>.</p>`;
}
