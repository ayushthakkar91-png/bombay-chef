const gbp = (pence: number) => `£${(pence / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * What the current filter actually comes to.
 *
 * These are totals across every matching order, not the ten rows on screen,
 * which is the question a manager is asking when they narrow to cash
 * deliveries last week. The cash and card split is here because it is the
 * reason to run the filter at all: cash is money somebody has to hand over
 * at the door, and it has to be reconciled against the till.
 */
export function OrderSummary({
  totalPence,
  orders,
  avgPence,
  cashPence,
  cardPence,
  dineInPence,
}: {
  totalPence: number;
  orders: number;
  avgPence: number;
  cashPence: number;
  cardPence: number;
  dineInPence: number;
}) {
  const share = (pence: number) => (totalPence > 0 ? Math.round((pence / totalPence) * 100) : 0);

  return (
    <section aria-label="Totals for the current filter" className="rounded-lg border border-sand bg-surface">
      <div className="border-b border-sand px-5 py-3">
        <h2 className="text-sm font-semibold text-text">Overview</h2>
      </div>

      {orders === 0 ? (
        <p className="px-5 py-6 text-sm text-body">No orders match this filter.</p>
      ) : (
        <>
          <dl className="divide-y divide-sand">
            <div className="flex items-baseline justify-between gap-4 px-5 py-3">
              <dt className="text-sm text-body">Total</dt>
              <dd className="text-xl font-semibold tabular-nums text-text">{gbp(totalPence)}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 px-5 py-3">
              <dt className="text-sm text-body">Orders</dt>
              <dd className="text-sm font-medium tabular-nums text-text">{orders.toLocaleString("en-GB")}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 px-5 py-3">
              <dt className="text-sm text-body">Average order</dt>
              <dd className="text-sm font-medium tabular-nums text-text">{gbp(avgPence)}</dd>
            </div>
          </dl>

          <div className="border-t border-sand px-5 py-4">
            <p className="mb-2 text-xs font-medium uppercase tracking-wider text-body/70">Cash and card</p>
            {/* A bar rather than two more numbers: the useful fact is the
                proportion, and the figures are written underneath anyway. */}
            <div className="flex h-2 overflow-hidden rounded-full bg-sand" role="presentation">
              <div className="bg-[#3a6b2e]" style={{ width: `${share(cashPence)}%` }} />
              <div className="bg-brass" style={{ width: `${share(cardPence)}%` }} />
              {/* What is left is dine-in, so it must not be painted as card. */}
              <div className="flex-1 bg-body/30" />
            </div>
            <dl className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1 text-xs">
              <div className="flex items-center gap-1.5">
                <span className="h-2 w-2 shrink-0 rounded-full bg-[#3a6b2e]" aria-hidden />
                <dt className="text-body">Cash</dt>
                <dd className="font-medium tabular-nums text-text">{gbp(cashPence)}</dd>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="h-2 w-2 shrink-0 rounded-full bg-brass" aria-hidden />
                <dt className="text-body">Card</dt>
                <dd className="font-medium tabular-nums text-text">{gbp(cardPence)}</dd>
              </div>
              {dineInPence > 0 && (
                <div className="flex items-center gap-1.5">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-body/30" aria-hidden />
                  <dt className="text-body">Dine-in, paid at the till</dt>
                  <dd className="font-medium tabular-nums text-text">{gbp(dineInPence)}</dd>
                </div>
              )}
            </dl>
          </div>
        </>
      )}
    </section>
  );
}
