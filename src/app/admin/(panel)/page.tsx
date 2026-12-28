import { AlertTriangle, ShoppingBag, CalendarDays, Gift, Award } from "lucide-react";

import { getStaffContext, hasCapability } from "@/lib/auth/dal";
import { getDashboardData, getBranchBreakdown } from "@/lib/repositories/dashboard";
import { listLocations } from "@/lib/repositories/admin-locations";
import { scopedLocationIds, filterScoped } from "@/lib/auth/scope";
import { Panel } from "@/components/admin/ui";
import { Figure, Delta, FigureStrip } from "@/components/admin/dashboard/parts";
import { RevenueChart } from "@/components/admin/dashboard/RevenueChart";
import { BranchBreakdown } from "@/components/admin/dashboard/BranchBreakdown";
import { StatusBadge } from "@/components/admin/StatusBadge";

const gbp = (p: number) => `£${Math.round(p / 100).toLocaleString("en-GB")}`;
const gbp2 = (p: number) => `£${(p / 100).toFixed(2)}`;
const KIND_ICON = { order: ShoppingBag, reservation: CalendarDays, giftcard: Gift, loyalty: Award } as const;
const at = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
const longDate = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long" }).format(d);

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ denied?: string; loc?: string }> }) {
  const [{ denied, loc }, ctx] = await Promise.all([searchParams, getStaffContext()]);

  // The header's branch switcher writes ?loc=. These figures used to ignore
  // it, so "Today's revenue" under the word "Battersea" was both branches
  // added together.
  // The dashboard is the one page everybody keeps, so that a restricted login
  // has somewhere to land. That makes it the one page where the takings have
  // to be hidden by hand: without this, withholding Reports from somebody
  // still showed them today's revenue and a 30-day chart the moment they
  // signed in.
  const showMoney = ctx ? hasCapability(ctx, "reports") : false;

  const scope = ctx ? scopedLocationIds(ctx) : null;
  const scoped = ctx ? filterScoped(await listLocations(false), scope) : [];
  // A login limited to certain branches never sees the whole business: with
  // no ?loc= it gets its first branch, not "all". Only an org-wide login
  // (scope null) defaults to every branch. Without this, a Battersea-only
  // manager opening the dashboard plainly saw £4,931 — both branches added
  // together — under the word "Battersea".
  const branch = scoped.find((l) => l.slug === loc || l.id === loc) ?? (scope === null ? null : scoped[0] ?? null);

  // eslint-disable-next-line react-hooks/purity -- request-time boundary in a Server Component
  const nowMs = Date.now();
  const now = new Date(nowMs);
  const firstName = ctx?.fullName?.split(" ")[0] ?? null;
  const where = branch?.name ?? "All branches";

  // Branch against branch, for a login that can actually see more than one.
  // With a single branch the table would be one row restating the figures
  // directly above it.
  const multiBranch = scoped.length > 1;

  // Neither of these needs the other, so they go together rather than one
  // after the next — a saved round trip is worth more than it sounds when
  // every one of them leaves the building.
  const [data, branchRows] = await Promise.all([
    getDashboardData(nowMs, branch?.id ?? null),
    multiBranch ? getBranchBreakdown(nowMs, scope) : Promise.resolve([]),
  ]);
  const breakdown = branchRows.map((r) => ({
    ...r,
    name: scoped.find((l) => l.id === r.locationId)?.name ?? "Unknown branch",
  }));

  return (
    <>
      {/* Masthead. Left-aligned, and it says plainly which branch and which
          day the figures below belong to — the old header said neither. */}
      <header className="mb-7 flex flex-col gap-3 border-b border-sand pb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-serif text-2xl leading-tight text-text md:text-3xl">
            {firstName ? `Welcome back, ${firstName}` : "Dashboard"}
          </h1>
          <p className="mt-1.5 text-sm text-body">
            {where} · {longDate(now)}
          </p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-2 self-start rounded-full border border-sand bg-surface px-3 py-1.5 text-xs font-medium text-body sm:self-auto">
          <span className="relative flex h-2 w-2" aria-hidden>
            <span className="absolute inline-flex h-full w-full rounded-full bg-[#3a6b2e] opacity-60 motion-safe:animate-ping" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-[#3a6b2e]" />
          </span>
          Live
        </span>
      </header>

      {denied && (
        <div role="alert" className="mb-6 flex items-start gap-3 rounded-lg border border-primary/25 bg-primary/5 px-4 py-3 text-sm text-primary">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>You don&apos;t have permission for that area. Ask a manager if you think you should.</p>
        </div>
      )}

      {/* Today. One surface, four figures, and revenue is the one allowed to
          be loud — the old grid gave gift card sales the same weight as the
          day's takings. */}
      <section className="rounded-lg border border-sand bg-surface motion-safe:animate-[settle-in_500ms_cubic-bezier(0.16,1,0.3,1)_both]">
        <div className="border-b border-sand px-5 py-3">
          <h2 className="text-sm font-semibold text-text">Today</h2>
        </div>
        <div className="grid gap-6 p-5 sm:grid-cols-2 lg:grid-cols-[1.5fr_1fr_1fr_1fr] lg:gap-0 lg:divide-x lg:divide-sand">
          {showMoney && (
            <div className="lg:pr-6">
              <Figure label="Revenue" value={gbp(data.todayRevenuePence)} size="hero">
                <Delta current={data.todayRevenuePence} previous={data.yesterdayRevenuePence} period="yesterday" />
              </Figure>
            </div>
          )}
          <div className="lg:px-6">
            <Figure
              label="Orders"
              value={data.todayOrders}
              size="lg"
              // How many is service; what they came to is the takings. The
              // average is the takings divided by the count, so it goes too.
              sub={showMoney && data.todayOrders > 0 ? `${gbp2(Math.round(data.todayRevenuePence / data.todayOrders))} average` : undefined}
            />
          </div>
          <div className="lg:px-6">
            <Figure
              label="Reservations"
              value={data.todayReservations}
              size="lg"
              sub={data.todayReservations > 0 ? "booked for today" : "none booked"}
            />
          </div>
          <div className="lg:pl-6">
            <Figure label="Covers" value={data.todayCovers} size="lg" sub="seats reserved" />
          </div>
        </div>
      </section>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.6fr_1fr]">
        {showMoney && (
          <Panel
            title="Revenue · last 30 days"
            actions={
              <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs">
                <span className="font-semibold tabular-nums text-text">{gbp(data.monthRevenuePence)}</span>
                <Delta current={data.last7Pence} previous={data.prev7Pence} period="prev 7 days" />
              </div>
            }
          >
            <RevenueChart data={data.revenueByDay} height={220} />
          </Panel>
        )}

        <Panel title="Recent activity">
          {data.activity.length === 0 ? (
            <div className="flex flex-col items-center gap-1 px-5 py-12 text-center">
              <p className="text-sm font-medium text-text">Nothing yet today</p>
              <p className="max-w-xs text-xs text-body">Orders, bookings, gift cards and rewards land here as they happen.</p>
            </div>
          ) : (
            <ul className="divide-y divide-sand">
              {data.activity.map((a, i) => {
                const Icon = KIND_ICON[a.kind];
                return (
                  <li
                    key={i}
                    className="flex items-center gap-3 px-5 py-3 transition-colors hover:bg-bg/60 motion-safe:animate-[settle-in_400ms_cubic-bezier(0.16,1,0.3,1)_both]"
                    style={{ animationDelay: `${Math.min(i * 35, 350)}ms` }}
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-brass/10 text-brass">
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-text">{a.title}</p>
                      <p className="truncate text-xs text-body">{a.detail}</p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      {a.status && (a.kind === "order" || a.kind === "reservation") && <StatusBadge kind={a.kind} status={a.status} />}
                      <span className="text-[11px] text-body/70">{at(a.at)}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>

      {multiBranch && showMoney && (
        <div className="mt-6">
          <Panel title="Branch breakdown" description="Last 30 days. Not affected by the branch switcher.">
            <BranchBreakdown rows={breakdown} />
          </Panel>
        </div>
      )}

      {/* The standing figures. These change slowly, so they sit quietly below
          today rather than competing with it. */}
      <div className="mt-8">
        <FigureStrip
          items={[
            // Money, so it follows the Reports tick like the rest.
            ...(showMoney
              ? [<Figure key="aov" label="Average order" value={gbp2(data.avgOrderPence)} sub={`${data.monthOrders.toLocaleString("en-GB")} orders · 30 days`} />]
              : []),
            <Figure key="ret" label="Returning customers" value={data.returningCustomers.toLocaleString("en-GB")} sub="2 or more orders" />,
            <Figure key="loy" label="Loyalty members" value={data.loyaltyMembers.toLocaleString("en-GB")} sub="opted in" />,
            ...(showMoney
              ? [<Figure key="gc" label="Gift cards sold" value={gbp(data.giftCardSalesPence)} sub="all time" />]
              : []),
          ]}
        />
      </div>
    </>
  );
}
