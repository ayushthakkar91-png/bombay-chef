import Link from "next/link";
import { PhoneCall, Printer } from "lucide-react";

/**
 * Orders is two screens: what is cooking now, and everything else.
 *
 * It used to be five sidebar entries behind a hub page. Taking a phone
 * order and checking the printer are jobs you start from here rather than
 * destinations you navigate to, so they sit as buttons on the right instead
 * of as tabs competing with the two views.
 */
export function OrdersNav({ current, locationId }: { current: "live" | "history"; locationId: string }) {
  const tab = (key: "live" | "history", href: string, label: string) => (
    <Link
      key={key}
      href={`${href}?loc=${locationId}`}
      aria-current={current === key ? "page" : undefined}
      className={`rounded-md px-3 py-1.5 text-sm transition-colors ${
        current === key ? "bg-primary text-on-dark" : "text-body hover:bg-sand/50 hover:text-text"
      }`}
    >
      {label}
    </Link>
  );

  return (
    <div className="mb-5 flex flex-wrap items-center gap-2">
      <nav className="flex gap-1 rounded-lg border border-sand bg-surface p-1" aria-label="Order views">
        {tab("live", "/admin/orders/live", "Live orders")}
        {tab("history", "/admin/orders/history", "All orders")}
      </nav>

      <div className="ml-auto flex items-center gap-2">
        <Link
          href={`/admin/orders/new?loc=${locationId}`}
          className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-2 text-sm font-medium text-on-dark transition-colors hover:bg-primary-dark active:scale-[0.98]"
        >
          <PhoneCall className="h-4 w-4" aria-hidden /> New order
        </Link>
        <Link
          href={`/admin/orders/print?loc=${locationId}`}
          aria-label="Kitchen printer"
          title="Kitchen printer"
          className="inline-flex items-center rounded-md border border-sand bg-surface p-2 text-body transition-colors hover:bg-sand/50 hover:text-text"
        >
          <Printer className="h-4 w-4" aria-hidden />
        </Link>
      </div>
    </div>
  );
}
