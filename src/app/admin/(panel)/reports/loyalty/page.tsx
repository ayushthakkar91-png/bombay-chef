import Link from "next/link";

import { requireRole } from "@/lib/auth/dal";
import { parseRange } from "@/lib/reports/range";
import { getLoyaltyReport } from "@/lib/reports/queries";
import { listLocations } from "@/lib/repositories/admin-locations";
import { listLoyaltyMembers } from "@/lib/repositories/admin-loyalty";
import { PENCE_PER_POINT, MIN_REDEEM_PENCE, TIERS, TIER_LABEL, WELCOME_DISCOUNT_PERCENT, BIRTHDAY_DISCOUNT_PERCENT } from "@/lib/loyalty/constants";
import { PageHeader, Panel, Stat } from "@/components/admin/ui";
import { ReportFilters } from "@/components/admin/reports/ReportFilters";
import { BarList } from "@/components/admin/reports/charts";
import { LoyaltyMembersTable } from "@/components/admin/loyalty/LoyaltyMembersTable";

const gbp = (pence: number) => `£${(pence / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const PAGE_SIZE = 25;

export default async function LoyaltyPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string; q?: string; sort?: string; page?: string }>;
}) {
  await requireRole("restaurant_manager");
  const sp = await searchParams;
  const range = parseRange(sp.days);
  const q = (sp.q ?? "").trim();
  const sort = (["points", "lifetime", "recent", "name"] as const).find((s) => s === sp.sort) ?? "points";
  const page = Math.max(1, Number.parseInt(sp.page ?? "1", 10) || 1);

  const [locations, report, members] = await Promise.all([
    listLocations(false),
    getLoyaltyReport(range),
    listLoyaltyMembers({ q: q || undefined, sort, page, pageSize: PAGE_SIZE }),
  ]);

  return (
    <>
      <PageHeader
        title="Loyalty"
        description={range.label}
        actions={<ReportFilters locations={locations} days={range.days} showLocation={false} />}
      />

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="Points issued" value={report.issued} hint={range.label.toLowerCase()} />
        <Stat label="Points redeemed" value={report.redeemed} hint={range.label.toLowerCase()} />
        <Stat label="Customer accounts" value={members.total.toLocaleString("en-GB")} hint="registered with us" />
        {/* The balance is a promise already made, so it is worth seeing in
            money rather than in points. */}
        <Stat
          label="Outstanding points"
          value={members.totalPoints.toLocaleString("en-GB")}
          hint={`${gbp(members.totalPoints * PENCE_PER_POINT)} if all redeemed`}
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_20rem] lg:items-start">
        <Panel
          title="Members"
          description="Everyone holding points, and what they are sitting on."
        >
          <LoyaltyMembersTable
            members={members.members}
            total={members.total}
            page={page}
            pageSize={PAGE_SIZE}
            query={q}
            sort={sort}
            days={range.days}
          />
        </Panel>

        <div className="flex flex-col gap-6">
          <Panel title="Members by tier">
            <BarList items={report.tiers} />
          </Panel>

          {/* The rules, stated. They are set in the code rather than here,
              and saying so beats a settings form that changes nothing. */}
          <Panel title="How the scheme works" description="Set in code, not editable here yet.">
            <dl className="divide-y divide-sand text-sm">
              <Rule term="Earning" detail="1 point per £1 spent, on food, excluding delivery" />
              <Rule term="Redeeming" detail={`1 point = ${PENCE_PER_POINT}p, from ${gbp(MIN_REDEEM_PENCE)} upward`} />
              <Rule term="New customer" detail={`${WELCOME_DISCOUNT_PERCENT}% off the first order`} />
              <Rule term="Birthday" detail={`${BIRTHDAY_DISCOUNT_PERCENT}% off`} />
              <Rule
                term="Tiers"
                detail={TIERS.map((t) => `${TIER_LABEL[t.tier]} ${t.minLifetime}`).join(" · ")}
              />
            </dl>
          </Panel>

          <Panel title="Elsewhere">
            <ul className="divide-y divide-sand text-sm">
              <li>
                <Link href="/admin/customers" className="flex px-5 py-3 text-primary transition-colors hover:bg-bg/50">
                  All customers, including those with no points
                </Link>
              </li>
            </ul>
          </Panel>
        </div>
      </div>
    </>
  );
}

function Rule({ term, detail }: { term: string; detail: string }) {
  return (
    <div className="flex flex-col gap-0.5 px-5 py-3">
      <dt className="font-medium text-text">{term}</dt>
      <dd className="text-body">{detail}</dd>
    </div>
  );
}
