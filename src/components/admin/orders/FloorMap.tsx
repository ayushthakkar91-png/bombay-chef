"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import type { FloorTable } from "@/lib/repositories/dine-in-tabs";
import { money } from "@/lib/format";
import { TablePicker } from "./TablePicker";
import { openTab } from "@/app/admin/_actions/dine-in-tabs";

/**
 * The floor, as a waiter holds it: every table in the branch on one screen,
 * readable from arm's length in a dim room.
 *
 * What a square has to answer, in the half-second a waiter gives it:
 *  - is anything open on this table?
 *  - how much is on it?
 *  - does the kitchen still owe this table food I have not sent?
 *
 * The squares themselves are TablePicker, shared with the order pad so the
 * two screens can never disagree about what a table is called.
 */
export function FloorMap({
  tables,
  tabsReadable,
  locationId,
  locationName,
}: {
  tables: FloorTable[];
  /** False when the tables read but their open tabs did not. */
  tabsReadable: boolean;
  locationId: string;
  locationName: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // useTransition's flag lands a tick after the tap. A second tap inside that
  // tick would start a second openTab, so the guard is a ref, not state.
  const busy = useRef(false);

  function open(table: FloorTable) {
    if (busy.current) return;
    // A table already carrying a tab needs no round trip to reach it.
    if (table.tabId) {
      router.push(`/admin/orders/tables/${table.tabId}`);
      return;
    }
    busy.current = true;
    setError(null);
    setOpening(table.id);
    startTransition(async () => {
      try {
        // Safe if two waiters tap the same table at the same moment: the
        // server hands both of them the one tab rather than splitting the bill.
        const r = await openTab({ locationId, tableId: table.id });
        if (r.ok) router.push(`/admin/orders/tables/${r.tabId}`);
        else {
          setError(r.error);
          setOpening(null);
        }
      } catch {
        setError("Could not open that table. Check the tablet’s wifi and try again.");
        setOpening(null);
      } finally {
        busy.current = false;
      }
    });
  }

  const openTables = tables.filter((t) => t.tabId);
  const owing = openTables.filter((t) => t.unsentLines > 0).length;
  const onFloor = openTables.reduce((s, t) => s + t.totalPence, 0);

  return (
    <div>
      {/* Tables without their tabs. Every square would otherwise read as
          free on a floor that is full, which is worse than saying nothing. */}
      {!tabsReadable && (
        <p role="alert" className="mb-5 rounded-lg border border-brass/50 bg-brass/10 px-4 py-3 text-base text-[#6b5418]">
          What is open on these tables could not be read, so every square below shows as free. Reload before
          trusting it.
        </p>
      )}

      {tabsReadable && tables.length > 0 && (
        <p className="mb-5 text-base text-body">
          {openTables.length === 0 ? (
            <>Every table at {locationName} is free.</>
          ) : (
            <>
              {openTables.length} of {tables.length} tables open · {money(onFloor)} on the floor
              {owing > 0 && (
                <>
                  {" · "}
                  <span className="font-medium text-[#6b5418]">{owing} waiting to be sent</span>
                </>
              )}
            </>
          )}
        </p>
      )}

      {error && (
        <p role="alert" className="mb-5 rounded-lg border border-brass/50 bg-brass/10 px-4 py-3 text-base text-[#6b5418]">
          {error}
        </p>
      )}

      <TablePicker
        tables={tables}
        onPick={open}
        busyId={pending ? opening : null}
        showTabs
        locationName={locationName}
      />
    </div>
  );
}
