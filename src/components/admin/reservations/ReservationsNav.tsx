import Link from "next/link";

/**
 * The reservation screens, as one row of tabs.
 *
 * The sidebar carries a single Reservations entry, so these four views have
 * to find each other. Tabs rather than cards: they are four ways of looking
 * at the same bookings, used all through service, not a landing page you
 * pass through once.
 *
 * Tables and hours is settings rather than service, and it needs a role held
 * across the business, so it only appears for a login that can open it.
 */

const VIEWS = [
  { href: "/admin/reservations", label: "Bookings" },
  { href: "/admin/reservations/calendar", label: "Calendar" },
  { href: "/admin/reservations/waitlist", label: "Waitlist" },
  { href: "/admin/reservations/tables", label: "Tables & hours", minOrgRank: 2 },
] as const;

export function ReservationsNav({
  current,
  locationId,
  orgRank,
}: {
  /** The href of the page showing this nav. */
  current: string;
  locationId: string;
  orgRank: number;
}) {
  const views = VIEWS.filter((v) => !("minOrgRank" in v) || orgRank >= v.minOrgRank);
  if (views.length < 2) return null;

  return (
    <nav className="mb-5 flex flex-wrap gap-1 rounded-lg border border-sand bg-surface p-1" aria-label="Reservation views">
      {views.map((v) => {
        const active = v.href === current;
        return (
          <Link
            key={v.href}
            href={`${v.href}?loc=${locationId}`}
            aria-current={active ? "page" : undefined}
            className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
              active ? "bg-primary text-on-dark" : "text-body hover:bg-sand/50 hover:text-text"
            }`}
          >
            {v.label}
          </Link>
        );
      })}
    </nav>
  );
}
