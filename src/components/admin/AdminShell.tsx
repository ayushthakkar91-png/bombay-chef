"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  LayoutGrid,
  Activity,
  UtensilsCrossed,
  MapPin,
  CalendarDays,
  ShoppingBag,
  ChefHat,
  ConciergeBell,
  Users,
  Megaphone,
  Send,
  PieChart,
  Ticket,
  BadgePercent,
  BarChart3,
  PoundSterling,
  HandCoins,
  CalendarCheck,
  UserCheck,
  Mail,
  Gift,
  Gauge,
  CalendarClock,
  CalendarOff,
  UserCog,
  Package,
  Boxes,
  Trash2,
  Truck,
  FileText,
  Calculator,
  MessageSquare,
  MessageSquareText,
  Sparkles,
  LineChart,
  UsersRound,
  PackageSearch,
  Building2,
  Menu as MenuIcon,
  PanelLeftClose,
  PanelLeftOpen,
  X,
  LogOut,
} from "lucide-react";

import { logout } from "@/app/admin/_actions/auth";
import { isAdminPathEnabled } from "@/lib/admin/enabled-sections";
import { ROLE_LABEL, type Role } from "@/lib/auth/roles";
import { capabilityForPath, holdsCapability, type Capability } from "@/lib/auth/capabilities";
import { flags } from "@/lib/flags";
import { Badge, cx } from "./primitives";
import { useSidebarCollapsed } from "./useSidebarCollapsed";
import { GlobalSearch, QuickActions, NotificationsBell, HeaderLocation } from "./header/HeaderTools";

type NavItem = {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  minRank: number;
  /**
   * The page behind this link calls requireRole() with no branch, so only a
   * role held ACROSS the business satisfies it. Gated on orgRank, not rank.
   * A "restaurant manager at Battersea" is rank 3 at Battersea and rank 0
   * org-wide; showing these links to that login meant a click and a "you
   * don't have permission" banner.
   */
  orgWide?: boolean;
  /**
   * Only meaningful at a branch that takes table reservations. Hidden when
   * none of the login's branches does — Battersea has no bookings, and its
   * staff were looking at Reservations, Calendar and Waitlist screens that
   * could never hold anything.
   */
  needsReservations?: boolean;
  /**
   * "prefix" keeps the entry lit on its own sub-pages. Only for a link that
   * stands for a whole section, so a child route cannot light up a sibling.
   */
  match?: "exact" | "prefix";
};
type NavGroup = { heading?: string; items: NavItem[] };

// Reorganised into operational top-level sections. Every existing page is kept
// (no lost features, no dead links) — just regrouped for faster daily workflow.
const NAV: NavGroup[] = [
  {
    heading: "Operations",
    items: [
      { href: "/admin", label: "Dashboard", icon: LayoutDashboard, minRank: 1 },
      { href: "/admin/activity", label: "Activity & logs", icon: Activity, minRank: 1 },
      { href: "/admin/enquiries", label: "Enquiries", icon: Mail, minRank: 4, orgWide: true },
      { href: "/admin/operations", label: "Daily service", icon: Gauge, minRank: 2, orgWide: true },
      { href: "/admin/kitchen", label: "Kitchen", icon: ChefHat, minRank: 1 },
      // One entry, not five. Taking a phone order, working the queue,
      // looking up a past order and checking the printer are all the same
      // job; the Orders page is where you choose between them.
      { href: "/admin/orders", label: "Orders", icon: ShoppingBag, minRank: 1, match: "prefix" },
      // The exception to the one-entry rule above. A waiter on the floor opens
      // this and nothing else for a whole shift; making them go through the
      // Orders hub first costs a tap at every table.
      { href: "/admin/orders/dine-in", label: "Dine-in", icon: ConciergeBell, minRank: 1 },
      // Same exception, same reason. A waiter running tabs lives on the floor
      // map for a whole shift. "prefix" keeps it lit while they are inside
      // one table's tab, which is where they mostly are.
      { href: "/admin/orders/tables", label: "Tables", icon: LayoutGrid, minRank: 1, match: "prefix" },
    ],
  },
  {
    heading: "Customers",
    items: [
      // One entry for bookings. The calendar, the waitlist and the table
      // settings are four views of the same bookings, so they live as tabs
      // on the page rather than four lines of sidebar.
      { href: "/admin/reservations", label: "Reservations", icon: CalendarDays, minRank: 1, needsReservations: true, match: "prefix" },
      { href: "/admin/customers", label: "Customers", icon: Users, minRank: 3, orgWide: true },
      { href: "/admin/reports/loyalty", label: "Loyalty", icon: Sparkles, minRank: 3, orgWide: true },
      { href: "/admin/giftcards", label: "Gift cards", icon: Gift, minRank: 3, orgWide: true },
    ],
  },
  {
    heading: "Menu",
    items: [
      // One entry. The Menu page lists every section with its dishes, and
      // branch availability is a link from it.
      { href: "/admin/menu", label: "Menu", icon: UtensilsCrossed, minRank: 1, match: "prefix" },
    ],
  },
  {
    heading: "Marketing",
    items: [
      { href: "/admin/marketing", label: "CRM", icon: Megaphone, minRank: 3, orgWide: true },
      { href: "/admin/marketing/campaigns", label: "Campaigns", icon: Send, minRank: 3, orgWide: true },
      { href: "/admin/marketing/segments", label: "Segments", icon: PieChart, minRank: 3, orgWide: true },
      { href: "/admin/marketing/promotions", label: "Promotions", icon: Ticket, minRank: 3, orgWide: true },
      { href: "/admin/marketing/popup", label: "Offers Popup", icon: BadgePercent, minRank: 3, orgWide: true },
      { href: "/admin/messaging", label: "SMS & WhatsApp", icon: MessageSquare, minRank: 3, orgWide: true },
      { href: "/admin/messaging/templates", label: "Message templates", icon: MessageSquareText, minRank: 3, orgWide: true },
    ],
  },
  {
    heading: "Analytics",
    items: [
      { href: "/admin/reports", label: "Reports", icon: BarChart3, minRank: 3, orgWide: true },
      { href: "/admin/reports/sales", label: "Sales", icon: PoundSterling, minRank: 3, orgWide: true },
      { href: "/admin/reports/tips", label: "Driver tips", icon: HandCoins, minRank: 3, orgWide: true },
      { href: "/admin/reports/reservations", label: "Reservation reports", icon: CalendarCheck, minRank: 3, orgWide: true },
      { href: "/admin/reports/customers", label: "Customer reports", icon: UserCheck, minRank: 3, orgWide: true },
      { href: "/admin/reports/marketing", label: "Marketing reports", icon: Mail, minRank: 3, orgWide: true },
      { href: "/admin/insights", label: "AI insights", icon: LineChart, minRank: 3, orgWide: true },
      { href: "/admin/insights/customers", label: "Customer insights", icon: UsersRound, minRank: 3, orgWide: true },
      { href: "/admin/insights/inventory", label: "Inventory insights", icon: PackageSearch, minRank: 3, orgWide: true },
    ],
  },
  {
    heading: "Inventory",
    items: [
      { href: "/admin/inventory", label: "Overview", icon: Package, minRank: 1 },
      { href: "/admin/inventory/stock", label: "Stock", icon: Boxes, minRank: 1 },
      { href: "/admin/inventory/waste", label: "Waste", icon: Trash2, minRank: 1 },
      { href: "/admin/inventory/purchase-orders", label: "Purchase orders", icon: FileText, minRank: 2 },
      { href: "/admin/inventory/suppliers", label: "Suppliers", icon: Truck, minRank: 3, orgWide: true },
      { href: "/admin/inventory/costing", label: "Costing", icon: Calculator, minRank: 3, orgWide: true },
    ],
  },
  {
    heading: "Settings",
    items: [
      { href: "/admin/locations", label: "Locations", icon: MapPin, minRank: 2, orgWide: true },
      { href: "/admin/staff", label: "Staff", icon: UserCog, minRank: 2, orgWide: true },
      { href: "/admin/staff/shifts", label: "Schedule", icon: CalendarClock, minRank: 1 },
      { href: "/admin/staff/leave", label: "Leave", icon: CalendarOff, minRank: 1 },
      { href: "/platform", label: "SaaS Platform", icon: Building2, minRank: 4 },
    ],
  },
];

function isActive(pathname: string, item: NavItem): boolean {
  // Exact by default — these nav groups are flat, so a child route shouldn't
  // also light up its sibling parent (e.g. /admin/reports vs /admin/reports/sales).
  if (item.match !== "prefix") return pathname === item.href;
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

export function AdminShell({
  children,
  user,
  rank,
  orgRank,
  topRole,
  locations = [],
  capabilities = [],
}: {
  children: React.ReactNode;
  user: { name: string | null; email: string | null };
  rank: number;
  /** Rank held across the whole business (org-wide grant), 0 if none. */
  orgRank: number;
  topRole: Role;
  locations?: { id: string; slug: string; name: string; reservationsEnabled?: boolean }[];
  /** Sections this login is ticked for. Empty means unrestricted — see capabilities.ts. */
  capabilities?: Capability[];
}) {
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = useState(false);

  // Collapsing the sidebar is a lasting preference, not a per-page one: a
  // till in a narrow corner of the counter wants the room back every time.
  const [collapsed, toggleCollapsed] = useSidebarCollapsed();

  const navFor = (compact: boolean) => (
    <nav className={cx("flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto py-4", compact ? "px-2" : "px-3")}>
      {NAV.map((group, gi) => {
        const anyReservations = locations.length === 0 || locations.some((l) => l.reservationsEnabled !== false);
        const items = group.items.filter((i) => {
          // The section this link belongs to, if it belongs to one. A link
          // with no capability (the dashboard, daily service) is kept: a
          // login that can open nothing has nowhere to land.
          const cap = capabilityForPath(i.href);
          return (i.orgWide ? orgRank : rank) >= i.minRank &&
            (cap === null || holdsCapability(capabilities, cap)) &&
            (!i.needsReservations || anyReservations) &&
            (i.href !== "/platform" || flags.platform) &&
            isAdminPathEnabled(i.href);
        });
        if (items.length === 0) return null;
        return (
          <div key={gi} className="flex flex-col gap-1">
            {group.heading && !compact && (
              <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-body/70">
                {group.heading}
              </p>
            )}
            {/* Collapsed, the heading cannot be read, so a rule carries the
                grouping instead of leaving the icons in one undivided run. */}
            {group.heading && compact && gi > 0 && <div className="mx-2 mb-1 border-t border-sand" />}
            {items.map((item) => {
              const active = isActive(pathname, item);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setDrawerOpen(false)}
                  aria-current={active ? "page" : undefined}
                  // Collapsed, the label is gone from view but must stay
                  // available to a screen reader and to the hover tooltip.
                  className={cx(
                    "relative flex text-sm transition-colors",
                    compact
                      ? "flex-col items-center gap-1 rounded-md px-1 py-2.5"
                      : "items-center gap-3 rounded-md px-3 py-2",
                    active
                      ? "bg-primary/8 font-medium text-primary"
                      : "text-body hover:bg-sand/50 hover:text-text",
                    // A bar against the edge of the rail, where the eye
                    // already is, rather than a tint that has to be noticed.
                    active && compact && "before:absolute before:inset-y-1 before:-left-1 before:w-[3px] before:rounded-r-full before:bg-primary",
                  )}
                >
                  <Icon className={cx("shrink-0", compact ? "h-5 w-5" : "h-4.5 w-4.5")} strokeWidth={1.75} />
                  {compact ? (
                    // Wrapped, never clipped. "Order hi..." and "New or..."
                    // made the rail guesswork; a second line costs less than
                    // a name you cannot read.
                    <span className="w-full text-balance break-words text-center text-[10px] leading-[1.25]">
                      {item.label}
                    </span>
                  ) : (
                    item.label
                  )}
                </Link>
              );
            })}
          </div>
        );
      })}
    </nav>
  );

  const brandFor = (compact: boolean) =>
    compact ? (
      <Link
        href="/admin"
        title="Bombay Bicycle Chef"
        aria-label="Bombay Bicycle Chef management home"
        className="flex items-center justify-center py-4"
        onClick={() => setDrawerOpen(false)}
      >
        <span className="font-serif text-lg leading-none text-text">BBC</span>
      </Link>
    ) : (
      <Link href="/admin" className="flex flex-col px-5 py-4" onClick={() => setDrawerOpen(false)}>
        <span className="font-serif text-lg leading-none text-text">Bombay Bicycle Chef</span>
        <span className="mt-1 text-[11px] uppercase tracking-[0.2em] text-brass">Management</span>
      </Link>
    );

  return (
    <div className="min-h-screen bg-bg text-text">
      {/* Desktop / tablet sidebar */}
      <aside
        className={cx(
          "fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-sand bg-surface md:flex",
          "motion-safe:transition-[width] motion-safe:duration-200 motion-safe:ease-out",
          collapsed ? "w-[7rem]" : "w-64",
        )}
      >
        {brandFor(collapsed)}
        <div className="border-t border-sand" />
        {navFor(collapsed)}
      </aside>

      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-40 md:hidden">
          <div className="absolute inset-0 bg-text/40" onClick={() => setDrawerOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-64 flex-col border-r border-sand bg-surface">
            <div className="flex items-center justify-between pr-2">
              {brandFor(false)}
              <button
                type="button"
                aria-label="Close menu"
                onClick={() => setDrawerOpen(false)}
                className="rounded-md p-2 text-body hover:bg-sand/60"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="border-t border-sand" />
            {navFor(false)}
          </aside>
        </div>
      )}

      {/* Main column */}
      <div
        className={cx(
          "motion-safe:transition-[padding] motion-safe:duration-200 motion-safe:ease-out",
          collapsed ? "md:pl-[7rem]" : "md:pl-64",
        )}
      >
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-sand bg-surface/90 px-4 backdrop-blur supports-[backdrop-filter]:bg-surface/75 md:px-8">
          <button
            type="button"
            aria-label="Open menu"
            onClick={() => setDrawerOpen(true)}
            className="rounded-md p-2 text-body hover:bg-sand/60 md:hidden"
          >
            <MenuIcon className="h-5 w-5" />
          </button>

          <button
            type="button"
            onClick={toggleCollapsed}
            aria-pressed={collapsed}
            aria-label={collapsed ? "Expand the menu" : "Collapse the menu"}
            title={collapsed ? "Expand the menu" : "Collapse the menu"}
            className="hidden rounded-md p-2 text-body transition-colors hover:bg-sand/60 hover:text-text md:inline-flex"
          >
            {collapsed ? <PanelLeftOpen className="h-5 w-5" /> : <PanelLeftClose className="h-5 w-5" />}
          </button>

          {/* Which branch you are managing is the first thing to read, so it
              sits at the start of the bar rather than lost among the tools. */}
          <HeaderLocation locations={locations} />

          <GlobalSearch />

          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <QuickActions orgRank={orgRank} anyReservations={locations.length === 0 || locations.some((l) => l.reservationsEnabled !== false)} />
            <NotificationsBell />
            {/* Who is signed in, and as what. The role was printed twice
                here — once under the name and again as a badge beside it —
                which read as a glitch and pushed "Sign out" onto two lines. */}
            <div className="hidden min-w-0 text-right lg:block">
              <p className="truncate text-sm font-medium leading-tight text-text">{user.name ?? user.email ?? "Staff"}</p>
              <p className="truncate text-xs leading-tight text-body">{ROLE_LABEL[topRole]}</p>
            </div>
            <span className="hidden sm:inline-flex lg:hidden">
              <Badge tone="accent">{ROLE_LABEL[topRole]}</Badge>
            </span>
            <form action={logout}>
              <button
                type="submit"
                className="flex items-center gap-1.5 whitespace-nowrap rounded-md border border-sand px-3 py-1.5 text-sm text-body transition-colors hover:bg-sand/50 hover:text-text active:scale-[0.98]"
              >
                <LogOut className="h-4 w-4 shrink-0" />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            </form>
          </div>
        </header>

        <main className="mx-auto max-w-6xl px-4 py-6 md:px-8 md:py-8">{children}</main>
      </div>
    </div>
  );
}
