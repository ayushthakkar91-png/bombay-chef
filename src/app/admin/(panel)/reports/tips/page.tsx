import { requireRole } from "@/lib/auth/dal";
import { getTipsReport } from "@/lib/reports/tips";
import { PageHeader, Panel, Stat } from "@/components/admin/ui";

const gbp = (p: number) => new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(p / 100);

const day = (dateISO: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short" })
    .format(new Date(`${dateISO}T12:00:00Z`));

/**
 * Driver tips, by the week they were taken.
 *
 * Weekly because that is how they are paid: one pot at the end of the week.
 * The system does not record who drove an order, so this gives the money and
 * leaves the split to whoever knows who was on that week.
 *
 * The section guard above this page means only a login ticked for Reports can
 * open it — tips are takings.
 */
export default async function TipsReportPage() {
  await requireRole("restaurant_manager");
  const report = await getTipsReport(8);

  if (!report) {
    return (
      <>
        <PageHeader title="Driver tips" description="Weekly, for paying out." />
        <Panel title="Unavailable"><p className="p-5 text-sm text-body">Can&rsquo;t reach the database just now.</p></Panel>
      </>
    );
  }

  // The week that just finished is the one being paid, so it leads. The
  // current week is still being traded and its total is not final.
  const current = report.weeks.find((w) => w.inProgress);
  const lastComplete = report.weeks.find((w) => !w.inProgress);

  return (
    <>
      <PageHeader title="Driver tips" description="Last 8 weeks, Monday to Sunday. London time." />

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat
          label="Last full week"
          value={gbp(lastComplete?.tipPence ?? 0)}
          hint={lastComplete ? `${day(lastComplete.startISO)} – ${day(lastComplete.endISO)}` : undefined}
        />
        <Stat
          label="This week so far"
          value={gbp(current?.tipPence ?? 0)}
          hint="still trading"
        />
        <Stat label="8-week total" value={gbp(report.tipPence)} hint={`${report.tippedOrders} tipped orders`} />
        <Stat
          label="Orders that tipped"
          value={report.deliveryOrders > 0 ? `${Math.round((report.tippedOrders / report.deliveryOrders) * 100)}%` : "—"}
          hint={`of ${report.deliveryOrders} delivery orders`}
        />
      </div>

      <div className="mt-6">
        <Panel title="By week" description="Newest first. Tips are collected with the order, so this money is already in the Stripe payout.">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-sand text-left">
                  <th className="px-5 py-2.5 font-medium text-body">Week</th>
                  <th className="px-5 py-2.5 text-right font-medium text-body">Tips</th>
                  <th className="px-5 py-2.5 text-right font-medium text-body">Tipped orders</th>
                  <th className="px-5 py-2.5 font-medium text-body">By branch</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-sand">
                {report.weeks.map((w) => (
                  <tr key={w.startISO} className="align-top">
                    <td className="whitespace-nowrap px-5 py-3">
                      <span className="font-medium text-text">{day(w.startISO)} – {day(w.endISO)}</span>
                      {w.inProgress && <span className="ml-2 text-xs text-body">so far</span>}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right font-semibold tabular-nums text-text">
                      {gbp(w.tipPence)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right tabular-nums text-body">
                      {w.tippedOrders}
                      {w.deliveryOrders > 0 && <span className="text-body/70"> / {w.deliveryOrders}</span>}
                    </td>
                    <td className="px-5 py-3 text-body">
                      {w.byBranch.length === 0
                        ? "—"
                        : w.byBranch.map((b) => `${b.name} ${gbp(b.tipPence)}`).join(" · ")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>

      <p className="mt-4 text-xs text-body">
        A tip belongs to the week its order was placed, and a cancelled or refunded order&rsquo;s tip is not counted.
        Nobody records which driver took which order, so these are totals to split, not per-driver figures.
      </p>
    </>
  );
}
