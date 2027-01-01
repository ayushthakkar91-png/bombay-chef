"use client";

import Link from "next/link";
import { Flame } from "lucide-react";

import type { FloorTable } from "@/lib/repositories/dine-in-tabs";
import { money } from "@/lib/format";
import { Spinner } from "@/components/admin/primitives";

/**
 * Choosing a table, the one way, on every screen that asks.
 *
 * It replaced a typed keypad on the order pad, and that is the whole point:
 * a waiter who types "6" where the room calls it "Window 2" puts a ticket on
 * the pass that nobody can place. The branch's own `tables` records are the
 * only names the kitchen, the bookings diary and this screen agree on, so
 * they are the only names on offer.
 *
 * A grid and not a floor plan. Real positions would have to be drawn, kept
 * in step with a room that gets rearranged for a party of twelve, and would
 * still be read as "table 6 is third along" — which the branch's own sort
 * order already says, for free.
 *
 * The grid grows with the branch rather than assuming a number: six tables
 * and twenty both fill it from the same rules.
 */
export function TablePicker({
  tables,
  onPick,
  busyId = null,
  disabled = false,
  showTabs = false,
  locationName,
}: {
  tables: FloorTable[];
  onPick: (table: FloorTable) => void;
  /** The table whose tap is still travelling, if any. */
  busyId?: string | null;
  disabled?: boolean;
  /**
   * Show what is open on each table. The floor map must; the one-shot pad
   * has no tab to show and only needs the names.
   */
  showTabs?: boolean;
  locationName: string;
}) {
  if (tables.length === 0) {
    // A waiter staring at an empty floor cannot tell a broken screen from a
    // branch nobody has set up. Say which it is, and where the fix lives.
    return (
      <div className="rounded-lg border border-dashed border-sand px-6 py-10 text-center">
        <p className="font-serif text-2xl leading-snug text-text">No tables set up for {locationName}</p>
        <p className="mx-auto mt-3 max-w-prose text-base text-body">
          This branch has no active tables yet, so there is nothing to seat anybody at. A manager adds them
          under Reservations → Tables &amp; hours; they are the same tables the bookings diary uses.
        </p>
        <Link
          href="/admin/reservations/tables"
          className="mt-6 inline-block rounded-lg bg-text px-6 py-4 text-base font-medium text-on-dark transition-colors hover:bg-text/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
        >
          Open Tables &amp; hours
        </Link>
      </div>
    );
  }

  // Zones only earn a heading when the branch actually uses more than one.
  // One heading over the whole floor is a line of type that pushes the
  // bottom row off a tablet screen and says nothing.
  const zones = [...new Set(tables.map((t) => t.zone ?? ""))];

  if (zones.length === 1) {
    return <Grid tables={tables} onPick={onPick} busyId={busyId} disabled={disabled} showTabs={showTabs} />;
  }

  return (
    <div>
      {zones.map((z) => (
        <section key={z} className="mt-6 first:mt-0">
          <h2 className="mb-3 text-sm font-medium uppercase tracking-widest text-body">{z || "Main room"}</h2>
          <Grid
            tables={tables.filter((t) => (t.zone ?? "") === z)}
            onPick={onPick}
            busyId={busyId}
            disabled={disabled}
            showTabs={showTabs}
          />
        </section>
      ))}
    </div>
  );
}

function Grid({
  tables,
  onPick,
  busyId,
  disabled,
  showTabs,
}: {
  tables: FloorTable[];
  onPick: (t: FloorTable) => void;
  busyId: string | null;
  disabled: boolean;
  showTabs: boolean;
}) {
  return (
    // Four across from a tablet's width up, which puts sixteen tables in four
    // rows with no scrolling. Each square is a little wider than tall so a
    // long name ("Window 2") sets on one line at a size readable standing up.
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {tables.map((t) => (
        <li key={t.id}>
          <TableSquare
            table={t}
            showTab={showTabs}
            onClick={() => onPick(t)}
            busy={busyId === t.id}
            // One tap at a time. A waiter walking past taps three squares in
            // a second, and without this the screen lands on whichever
            // request finished last rather than the table they meant.
            disabled={disabled || (busyId !== null && busyId !== t.id)}
          />
        </li>
      ))}
    </ul>
  );
}

function TableSquare({
  table,
  showTab,
  onClick,
  busy,
  disabled,
}: {
  table: FloorTable;
  showTab: boolean;
  onClick: () => void;
  busy: boolean;
  disabled: boolean;
}) {
  const open = showTab && table.tabId !== null;
  const owes = open && table.unsentLines > 0;

  // Three states, three whole surfaces — not a stripe down one edge. The
  // square is the signal, so it reads from across the room rather than
  // needing the waiter to find a 4px marker. Free tables stay plain rather
  // than greyed: most of the floor is free early on, and a screen of
  // disabled-looking squares reads as broken.
  const skin = owes
    ? "border-brass bg-brass/10 hover:bg-brass/15"
    : open
      ? "border-text/25 bg-sand hover:bg-sand/70"
      : "border-sand bg-surface hover:bg-sand/40";

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={
        open
          ? `${table.name}, ${money(table.totalPence)}${owes ? `, ${table.unsentLines} not sent to the kitchen` : ""}`
          : `${table.name}${table.seats > 0 ? `, seats ${table.seats}` : ""}`
      }
      className={`flex aspect-[5/4] w-full flex-col items-center justify-center gap-1 rounded-lg border px-3 py-3 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-bg disabled:cursor-not-allowed disabled:opacity-50 motion-safe:active:scale-[0.99] ${skin}`}
    >
      <span className="font-serif text-3xl leading-none text-text">{table.name}</span>

      {busy ? (
        <span className="mt-1 text-sm text-body"><Spinner /></span>
      ) : open ? (
        <>
          <span className="text-lg font-medium tabular-nums leading-tight text-text">{money(table.totalPence)}</span>
          {owes ? (
            <span className="inline-flex items-center gap-1.5 text-sm font-medium text-[#6b5418]">
              <Flame className="h-4 w-4" strokeWidth={2} />
              {table.unsentLines} to send
            </span>
          ) : (
            <span className="text-sm text-body">with the kitchen</span>
          )}
        </>
      ) : (
        <span className="text-sm text-body">{table.seats > 0 ? `Seats ${table.seats}` : "Free"}</span>
      )}
    </button>
  );
}
