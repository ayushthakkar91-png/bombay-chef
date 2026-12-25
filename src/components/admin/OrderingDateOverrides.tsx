"use client";

import { useActionState } from "react";

import type { AdminOverride } from "@/lib/repositories/ordering-hours";
import { IDLE } from "@/lib/admin/validation";
import { deleteOrderingOverride, saveOrderingOverride } from "@/app/admin/_actions/ordering-overrides";
import { useActionResult } from "@/components/admin/useActionResult";
import { Banner, SubmitButton } from "@/components/admin/primitives";

/**
 * Hours for one named date at this branch — Christmas, a bank holiday, a day
 * the kitchen shuts.
 *
 * Separate from the weekly table on purpose. Editing the Friday row to open at
 * 15:00 on Christmas Day also moves every other Friday, and relies on somebody
 * remembering to put it back. A date here applies once and then stops
 * mattering on its own.
 *
 * Per branch, like the weekly hours above it: each branch has its own card and
 * its own list, because they do not close on the same days.
 */

const FULFILMENTS = [
  { key: "collection" as const, label: "Collection" },
  { key: "delivery" as const, label: "Delivery" },
];

const dayLabel = (dateISO: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(`${dateISO}T12:00:00Z`));

/** The two rows saved for one date, keyed by fulfilment. */
function groupByDate(rows: AdminOverride[]): { dateISO: string; note: string | null; rows: AdminOverride[] }[] {
  const byDate = new Map<string, { dateISO: string; note: string | null; rows: AdminOverride[] }>();
  for (const r of rows) {
    const g = byDate.get(r.dateISO) ?? { dateISO: r.dateISO, note: r.note, rows: [] };
    g.note ??= r.note;
    g.rows.push(r);
    byDate.set(r.dateISO, g);
  }
  return [...byDate.values()].sort((a, b) => a.dateISO.localeCompare(b.dateISO));
}

function summarise(rows: AdminOverride[]): string {
  return FULFILMENTS.map((f) => {
    const r = rows.find((x) => x.fulfilment === f.key);
    if (!r) return `${f.label} as usual`;
    return r.isOpen ? `${f.label} ${r.opensAt}–${r.closesAt}` : `${f.label} closed`;
  }).join(" · ");
}

export function OrderingDateOverrides({
  locationId,
  locationName,
  overrides,
}: {
  locationId: string;
  locationName: string;
  overrides: AdminOverride[];
}) {
  const [saveState, save] = useActionState(saveOrderingOverride, IDLE);
  const [removeState, remove] = useActionState(deleteOrderingOverride, IDLE);
  useActionResult(saveState);
  useActionResult(removeState);

  const groups = groupByDate(overrides);
  // Today in London, so the date box cannot be pointed at a day already gone.
  const todayISO = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London" }).format(new Date());

  return (
    <div className="rounded-lg border border-sand bg-surface p-5">
      <div className="mb-4">
        <h3 className="text-sm font-semibold text-text">Special dates — {locationName}</h3>
        <p className="mt-1 text-xs text-body">
          Hours for one date only, replacing that day&rsquo;s usual times at this branch. Nothing to undo afterwards —
          a date stops applying once it has passed. Times are London time.
        </p>
      </div>

      {/* Whichever form last said something. IDLE carries no message, so an
          untouched save never hides the result of a remove. */}
      <Banner state={saveState.message ? saveState : removeState} />

      {groups.length > 0 && (
        <ul className="mt-4 flex flex-col gap-2">
          {groups.map((g) => (
            <li
              key={g.dateISO}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-sand/60 bg-white px-3 py-2"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-text">{dayLabel(g.dateISO)}</p>
                <p className="text-xs text-body">
                  {summarise(g.rows)}
                  {g.note ? ` — ${g.note}` : ""}
                </p>
              </div>
              <form action={remove}>
                <input type="hidden" name="locationId" value={locationId} />
                <input type="hidden" name="onDate" value={g.dateISO} />
                <SubmitButton className="text-xs">Remove</SubmitButton>
              </form>
            </li>
          ))}
        </ul>
      )}

      <form action={save} className="mt-4 border-t border-sand pt-4">
        <input type="hidden" name="locationId" value={locationId} />

        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-xs text-body">
            Date
            <input
              type="date"
              name="onDate"
              min={todayISO}
              required
              className="rounded-md border border-sand bg-white px-2 py-1 text-sm tabular-nums"
            />
          </label>

          {FULFILMENTS.map((f) => (
            <div key={f.key} className="flex flex-col gap-1 text-xs text-body">
              {f.label}
              <div className="flex items-center gap-1.5">
                <input
                  type="time"
                  name={`${f.key}-opens`}
                  defaultValue="15:00"
                  aria-label={`${f.label} opens`}
                  className="rounded-md border border-sand bg-white px-2 py-1 text-sm tabular-nums"
                />
                <span>–</span>
                <input
                  type="time"
                  name={`${f.key}-closes`}
                  defaultValue={f.key === "collection" ? "22:45" : "22:30"}
                  aria-label={`${f.label} closes`}
                  className="rounded-md border border-sand bg-white px-2 py-1 text-sm tabular-nums"
                />
                <label className="ml-1 flex items-center gap-1">
                  <input type="checkbox" name={`${f.key}-open`} defaultChecked aria-label={`${f.label} available`} />
                  on
                </label>
              </div>
            </div>
          ))}

          <label className="flex min-w-[140px] flex-1 flex-col gap-1 text-xs text-body">
            Note (optional)
            <input
              type="text"
              name="note"
              maxLength={120}
              placeholder="Christmas Day"
              className="rounded-md border border-sand bg-white px-2 py-1 text-sm"
            />
          </label>
        </div>

        <div className="mt-4 flex items-center justify-between gap-3">
          <p className="text-xs text-body">
            Untick a box to close that kind of order for the day — collection and delivery are set separately, so the
            counter can serve on a day no driver goes out. Saving the same date again replaces it.
          </p>
          <SubmitButton>Add date</SubmitButton>
        </div>
      </form>
    </div>
  );
}
