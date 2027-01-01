"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, Minus, Plus, Printer, Trash2, TriangleAlert } from "lucide-react";

import type { OrderingMenu, OrderMenuItem, OrderModifier } from "@/lib/repositories/ordering-menu";
import type { Tab, TabLine } from "@/lib/repositories/dine-in-tabs";
import { money } from "@/lib/format";
import { Spinner } from "@/components/admin/primitives";
import { MenuBrowser } from "./MenuBrowser";
import { Sheet, StepButton, type Attempt } from "./pad-ui";
import { addTabItem, closeTab, sendRound, updateTabItem, voidTabItem } from "@/app/admin/_actions/dine-in-tabs";

/**
 * One table's tab: everything it has ordered all evening.
 *
 * The screen is built around a single split, because that split is the only
 * thing a waiter needs to know before touching anything:
 *
 *   what the kitchen HAS   — locked, and undoing it is a conversation
 *   what it has NOT        — still the waiter's, freely editable
 *
 * So the two live in separate sections with different affordances rather
 * than one list with disabled buttons scattered through it. A row that can
 * be edited carries a stepper, a note and a bin; a row that cannot carries
 * none of them, only Cancel. Nothing on screen offers an edit the server
 * would refuse — but the server re-checks anyway, because a round can go
 * while a thumb is already moving, and when it refuses the refusal is shown
 * rather than swallowed.
 */

/** A dish added but not yet confirmed by the database. */
type Provisional = {
  tempId: string;
  name: string;
  unitPence: number;
  qty: number;
  modifiers: { id: string; name: string }[];
  /** Its write came back; the next server render is allowed to replace it. */
  resolved: boolean;
};

/** How long a stepper tap waits for its neighbours before it costs a request. */
const WRITE_DEBOUNCE_MS = 400;

export function TableTab({
  tab,
  menu,
  location,
  takenBy,
}: {
  tab: Tab;
  menu: OrderingMenu;
  location: { id: string; slug: string; name: string };
  takenBy: string;
}) {
  const router = useRouter();

  // The server's lines are the truth; this is a copy a thumb can move before
  // the round trip lands, so a stepper feels like a stepper and not a form.
  const [lines, setLines] = useState<TabLine[]>(tab.lines);
  const [provisional, setProvisional] = useState<Provisional[]>([]);

  const [error, setError] = useState<string | null>(null);
  /**
   * A cancelled dish the kitchen was NOT told about. Held apart from `error`
   * because it is not an error the screen can clear: somebody has to walk to
   * the pass and say it out loud, and only they can dismiss it.
   */
  const [untold, setUntold] = useState<{ qty: number; name: string } | null>(null);

  const [adding, setAdding] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState<TabLine | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const [closed, setClosed] = useState<{ totalPence: number } | null>(null);

  const [writing, startWrite] = useTransition();
  const [sending, startSend] = useTransition();

  // Lines whose on-screen value has not reached the database yet. A server
  // render that lands mid-edit must not undo the digit under the thumb, and
  // nothing may be sent until every one of them has been written.
  //
  // The set is a ref because the re-sync effect below has to read it as it
  // stands at that instant, not as it stood when the effect was declared;
  // the count beside it is only so the screen re-renders when it changes.
  const dirty = useRef(new Set<string>());
  const [dirtyCount, setDirtyCount] = useState(0);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const pendingTimers = timers.current;
    return () => { for (const t of pendingTimers.values()) clearTimeout(t); };
  }, []);

  // Re-sync whenever the server re-renders, keeping any line still mid-edit.
  useEffect(() => {
    setLines((prev) => tab.lines.map((l) => (dirty.current.has(l.id) ? prev.find((p) => p.id === l.id) ?? l : l)));
    setProvisional((prev) => prev.filter((p) => !p.resolved));
  }, [tab]);

  /* ---- The split the screen is built on ---------------------------------- */

  const live = lines.filter((l) => !l.voidedAt);
  const unsent = live.filter((l) => !l.sentOrderId);
  const sentLines = lines.filter((l) => l.sentOrderId);
  const unsentLines = lines.filter((l) => !l.sentOrderId);

  /** Rounds, oldest first, each the set of lines one ticket carried. */
  const rounds = useMemo(() => {
    const byOrder = new Map<string, { sentAt: string | null; lines: TabLine[] }>();
    for (const l of sentLines) {
      const key = l.sentOrderId as string;
      const round = byOrder.get(key) ?? { sentAt: l.sentAt, lines: [] };
      round.lines.push(l);
      byOrder.set(key, round);
    }
    return [...byOrder.entries()]
      .map(([id, r]) => ({ id, ...r }))
      .sort((a, b) => (a.sentAt ?? "").localeCompare(b.sentAt ?? ""));
  }, [sentLines]);

  const billPence =
    live.reduce((s, l) => s + l.unitPence * l.qty, 0) +
    provisional.reduce((s, p) => s + p.unitPence * p.qty, 0);

  /** Nothing may be sent or closed while a change is still on its way down. */
  const saving = dirtyCount > 0 || provisional.length > 0 || writing;

  /* ---- Sending ----------------------------------------------------------- */

  /**
   * No idempotency key is minted here any more.
   *
   * A key minted on this tablet could only ever protect this tablet. Two
   * waiters with table 6 open both tapping Send produced two different keys,
   * so the orders table took both: two kitchen tickets, the food cooked
   * twice, two totals in the reports against a tab that counts it once.
   *
   * The server now derives the key from the tab and the exact set of lines
   * going out, so both tablets produce the SAME key and land on one order.
   * That also makes a retry safe by construction: the same dishes hash to
   * the same key, so tapping Send again after a lost reply can only hand
   * back the order that already exists. The screen still says when an
   * outcome is unknown, because it is — it no longer has to stop the waiter.
   */
  // useTransition's flag lands a tick after the click. A second tap inside
  // that tick would start a second send, so the guard is a ref, not state.
  const sendGuard = useRef(false);
  /** A send whose reply never came back, and what it was sent with. */
  const [unresolvedAttempt, setUnresolvedAttempt] = useState<Attempt | null>(null);

  const sendSig = JSON.stringify(unsent.map((l) => [l.id, l.qty, l.notes ?? ""]));
  /** The round has moved on since that attempt, so Send means something new. */
  const attemptIsStale = unresolvedAttempt !== null && unresolvedAttempt.sig !== sendSig;

  const canSend = !sending && !saving && unsent.length > 0;

  function send() {
    if (sendGuard.current) return;
    if (!canSend) return;
    sendGuard.current = true;
    const attempt: Attempt = { sig: sendSig, table: tab.tableName, items: unsent.reduce((s, l) => s + l.qty, 0) };
    setError(null);
    startSend(async () => {
      try {
        const r = await sendRound({ tabId: tab.id, locationId: location.id, locationSlug: location.slug });
        if (r.ok) setUnresolvedAttempt(null);
        else setError(r.error);
        router.refresh();
      } catch {
        // The tablet lost the room's wifi part-way through. We do not know
        // whether the kitchen got it, which is a different thing from
        // knowing it did not. Say so, and leave Send usable: the key follows
        // the dishes, so a second tap cannot become a second ticket.
        setUnresolvedAttempt(attempt);
        setError(null);
      } finally {
        sendGuard.current = false;
      }
    });
  }

  /* ---- Changing what is not sent ----------------------------------------- */

  /** Moves the number now, writes it once the taps stop. */
  function edit(line: TabLine, qty: number, notes: string) {
    if (line.sentOrderId) return;
    setLines((prev) => (qty <= 0 ? prev.filter((l) => l.id !== line.id) : prev.map((l) => (l.id === line.id ? { ...l, qty, notes } : l))));
    dirty.current.add(line.id);
    setDirtyCount(dirty.current.size);

    const existing = timers.current.get(line.id);
    if (existing) clearTimeout(existing);
    timers.current.set(
      line.id,
      setTimeout(() => {
        timers.current.delete(line.id);
        startWrite(async () => {
          try {
            const r = await updateTabItem({ lineId: line.id, locationId: location.id, qty: Math.max(0, qty), notes });
            // The refusal the server exists to make: the round went while
            // this tap was in flight. Say so and show the real state.
            if (!r.ok) setError(r.error);
          } catch {
            setError("That change did not save. Check the tablet’s wifi.");
          } finally {
            dirty.current.delete(line.id);
            setDirtyCount(dirty.current.size);
            router.refresh();
          }
        });
      }, WRITE_DEBOUNCE_MS),
    );
  }

  function addDish(item: OrderMenuItem, modifiers: OrderModifier[]) {
    const tempId = crypto.randomUUID();
    setError(null);
    setProvisional((prev) => [
      ...prev,
      {
        tempId,
        name: item.name,
        unitPence: item.pricePence + modifiers.reduce((s, m) => s + m.priceDeltaPence, 0),
        qty: 1,
        modifiers: modifiers.map((m) => ({ id: m.id, name: m.name })),
        resolved: false,
      },
    ]);
    startWrite(async () => {
      try {
        const r = await addTabItem({
          tabId: tab.id,
          locationId: location.id,
          itemId: item.id,
          modifierIds: modifiers.map((m) => m.id),
          modifierNames: modifiers.map((m) => m.name),
          qty: 1,
        });
        if (r.ok) {
          // Marked, not removed: dropping it here would blink the dish off
          // the tab until the next server render puts it back.
          setProvisional((prev) => prev.map((p) => (p.tempId === tempId ? { ...p, resolved: true } : p)));
          router.refresh();
        } else {
          setProvisional((prev) => prev.filter((p) => p.tempId !== tempId));
          setError(r.error);
        }
      } catch {
        setProvisional((prev) => prev.filter((p) => p.tempId !== tempId));
        setError(`${item.name} was not added. Check the tablet’s wifi and tap it again.`);
      }
    });
  }

  /* ---- Cancelling a dish the kitchen has --------------------------------- */

  function cancel(line: TabLine) {
    setConfirmCancel(null);
    setError(null);
    startWrite(async () => {
      try {
        const r = await voidTabItem({ lineId: line.id, locationId: location.id });
        // The one failure that is not really a failure: the bill is right,
        // the kitchen is not. Matched on the code, never on the wording — a
        // reworded sentence must not be able to downgrade the loudest alert
        // on the floor to an ordinary error. A second tap on an already
        // cancelled line comes back with this same code while the kitchen
        // still does not know, so the alarm returns instead of reading as
        // "handled".
        if (!r.ok && r.code === "kitchen_not_told") setUntold({ qty: line.qty, name: line.name });
        else if (!r.ok) setError(r.error);
      } catch {
        setError(`${line.name} may not have been cancelled. Reload this table and check.`);
      } finally {
        router.refresh();
      }
    });
  }

  /* ---- Closing ----------------------------------------------------------- */

  function close() {
    setConfirmClose(false);
    setError(null);
    startWrite(async () => {
      try {
        const r = await closeTab({ tabId: tab.id, locationId: location.id });
        if (r.ok) setClosed({ totalPence: r.totalPence });
        else { setError(r.error); router.refresh(); }
      } catch {
        setError("The table could not be closed. Check the tablet’s wifi and try again.");
      }
    });
  }

  const floorHref = `/admin/orders/tables?loc=${encodeURIComponent(location.slug)}`;

  /* ======================= Closed ======================= */
  if (closed) {
    return (
      <div className="mx-auto max-w-md py-10 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-sand text-text">
          <Check className="h-7 w-7" strokeWidth={2} />
        </div>
        <p className="mt-6 text-lg text-body">{tab.tableName} is closed</p>
        <p className="font-serif text-6xl leading-none tracking-tight tabular-nums text-text">{money(closed.totalPence)}</p>
        <p className="mt-4 text-base text-body">Settled at the till — nothing has been charged here.</p>
        <button
          type="button"
          autoFocus
          onClick={() => router.push(floorHref)}
          className="mt-8 w-full rounded-lg bg-text px-6 py-5 text-lg font-medium text-on-dark transition-colors hover:bg-text/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
        >
          Back to the floor
        </button>
      </div>
    );
  }

  /* ======================= The tab ======================= */
  return (
    <div className="pb-4">
      {/* Which table this is, stated once and always visible. */}
      <div className="mb-5 flex items-center justify-between gap-4 border-b border-sand pb-4">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-widest text-body">{location.name}</p>
          <h1 className="truncate font-serif text-3xl leading-tight text-text">{tab.tableName}</h1>
          <p className="mt-0.5 text-sm text-body">
            Open since {timeOf(tab.openedAt)}
            {tab.seats > 0 && ` · seats ${tab.seats}`}
          </p>
        </div>
        <button
          type="button"
          onClick={() => router.push(floorHref)}
          className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-sand px-4 py-3 text-base text-body transition-colors hover:bg-sand/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
        >
          <ArrowLeft className="h-5 w-5" /> Floor
        </button>
      </div>

      {/* The kitchen does not know. Nothing on this screen outranks it, so it
          sits above everything and only a person can clear it. */}
      {untold && (
        <div role="alert" className="mb-5 rounded-lg border-2 border-primary bg-primary/10 px-4 py-4">
          <p className="flex items-start gap-3 text-lg font-medium leading-snug text-primary-dark">
            <TriangleAlert className="mt-0.5 h-6 w-6 shrink-0" strokeWidth={2} />
            <span>
              {untold.qty} × {untold.name} is off the bill, but the kitchen was <strong>not</strong> told.
              Go to the pass and tell them now — they are still cooking it.
            </span>
          </p>
          <button
            type="button"
            onClick={() => setUntold(null)}
            className="mt-4 w-full rounded-lg bg-primary px-6 py-4 text-base font-medium text-on-dark transition-colors hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
          >
            I have told the kitchen
          </button>
        </div>
      )}

      {error && (
        <p role="alert" className="mb-5 rounded-lg border border-brass/50 bg-brass/10 px-4 py-3 text-base text-[#6b5418]">
          {error}
        </p>
      )}

      {/* ---- What the kitchen has ---- */}
      {rounds.length > 0 && (
        <section className="mb-7">
          <h2 className="text-sm font-medium uppercase tracking-widest text-body">With the kitchen</h2>
          {rounds.map((round, i) => (
            <div key={round.id} className="mt-4">
              <p className="flex items-center gap-2 text-sm text-body">
                <Printer className="h-4 w-4" strokeWidth={1.75} />
                Round {i + 1}
                {round.sentAt && ` · sent ${timeOf(round.sentAt)}`}
              </p>
              <ul className="mt-2 divide-y divide-sand rounded-lg border border-sand bg-surface">
                {round.lines.map((l) => (
                  <SentRow key={l.id} line={l} busy={writing} onCancel={() => setConfirmCancel(l)} />
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}

      {/* ---- What it does not ---- */}
      <section>
        <h2 className="text-sm font-medium uppercase tracking-widest text-body">Not sent yet</h2>
        {unsentLines.length === 0 && provisional.length === 0 ? (
          <p className="mt-3 rounded-lg border border-dashed border-sand px-4 py-6 text-center text-base text-body">
            {rounds.length === 0
              ? "Nothing on this table yet. Add the first dishes below."
              : "Everything has gone to the kitchen."}
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-sand rounded-lg border border-sand bg-surface">
            {unsentLines.map((l) =>
              l.voidedAt ? (
                <SentRow key={l.id} line={l} busy={writing} onCancel={() => undefined} />
              ) : (
                <UnsentRow key={l.id} line={l} onChange={(qty, notes) => edit(l, qty, notes)} />
              ),
            )}
            {provisional.map((p) => (
              <li key={p.tempId} className="flex items-center gap-3 px-4 py-4 opacity-60">
                <Spinner />
                <span className="min-w-0 flex-1 text-[17px] font-medium leading-snug text-text">
                  {p.name}
                  {p.modifiers.length > 0 && (
                    <span className="block text-sm font-normal text-body">{p.modifiers.map((m) => m.name).join(", ")}</span>
                  )}
                </span>
                <span className="shrink-0 text-base tabular-nums text-body">{money(p.unitPence * p.qty)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* ---- The bill, and the end of the evening ---- */}
      <div className="mt-7 border-t border-sand pt-4">
        <div className="flex items-baseline justify-between">
          <span className="text-base text-body">Bill so far</span>
          <span className="font-serif text-3xl tabular-nums text-text">{money(billPence)}</span>
        </div>
        <p className="mt-1 text-right text-sm text-body">Settled at the till. Nothing is charged here.</p>

        {unsent.length > 0 ? (
          <p className="mt-5 rounded-lg border border-sand px-4 py-3 text-base text-body">
            {unsent.length === 1 ? "One dish has" : `${unsent.length} dishes have`} not gone to the kitchen, so this
            table cannot be closed yet. Send them, or bin them.
          </p>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmClose(true)}
            disabled={saving || sending}
            className="mt-5 w-full rounded-lg bg-text px-6 py-5 text-lg font-medium text-on-dark transition-colors hover:bg-text/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-bg disabled:cursor-not-allowed disabled:bg-sand disabled:text-body/70"
          >
            Close table · {money(billPence)}
          </button>
        )}
        <p className="mt-3 text-center text-sm text-body">Served by {takenBy}.</p>
      </div>

      {/* ---- Pinned where a thumb already is ---- */}
      <div className="sticky bottom-0 -mx-4 mt-6 border-t border-sand bg-surface px-4 py-3 md:-mx-8 md:px-8">
        {/* A reply that never arrived. Unlike the one-shot pad this is not a
            dead end: the round is identified by its own dishes, so the worst
            a second tap can do is hand back the order that already exists. */}
        {unresolvedAttempt && (
          <div role="alert" className="mb-3 rounded-lg border border-brass/50 bg-brass/10 px-4 py-3 text-sm text-[#6b5418]">
            <p>
              <strong className="font-semibold">{unresolvedAttempt.table}</strong> — {unresolvedAttempt.items} item
              {unresolvedAttempt.items === 1 ? "" : "s"} — was sent and no reply came back.{" "}
              {attemptIsStale
                ? "The round has changed since, so Send now sends the dishes below. Check Live orders for that earlier one."
                : "Tap Send again — a round is named by its own dishes, so the kitchen cannot be given it twice."}
            </p>
            <p className="mt-1">
              Or open{" "}
              <a href="/admin/orders/live" target="_blank" rel="noopener" className="font-medium underline underline-offset-2">
                Live orders
              </a>{" "}
              and look for {unresolvedAttempt.table}.
            </p>
          </div>
        )}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setAdding(true)}
            disabled={sending}
            className="min-w-0 flex-1 rounded-lg border border-sand px-4 py-4 text-base font-medium text-text transition-colors hover:bg-sand/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass disabled:cursor-not-allowed disabled:opacity-60"
          >
            Add dishes
          </button>
          <button
            type="button"
            onClick={() => send()}
            disabled={!canSend}
            aria-busy={sending}
            className="shrink-0 rounded-lg bg-primary px-7 py-5 text-lg font-medium text-on-dark transition-colors hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:bg-sand disabled:text-body/70"
          >
            {sending ? (
              <span className="inline-flex items-center gap-2"><Spinner /> Sending…</span>
            ) : saving && unsent.length > 0 ? (
              <span className="inline-flex items-center gap-2"><Spinner /> Saving…</span>
            ) : (
              `Send${unsent.length > 0 ? ` ${unsent.length}` : ""} to kitchen`
            )}
          </button>
        </div>
      </div>

      {/* ---- Add dishes ---- */}
      <Sheet open={adding} onClose={() => setAdding(false)} title={`Add to ${tab.tableName}`}>
        <div className="px-4 pb-6 md:px-6">
          <div className="pt-4">
            <MenuBrowser
              menu={menu}
              countFor={(itemId) =>
                unsent.filter((l) => l.itemId === itemId).reduce((s, l) => s + l.qty, 0)
              }
              onPick={addDish}
            />
          </div>
          <button
            type="button"
            onClick={() => setAdding(false)}
            className="sticky bottom-0 mt-5 w-full rounded-lg bg-text px-6 py-5 text-lg font-medium text-on-dark transition-colors hover:bg-text/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
          >
            Done · {unsent.length + provisional.length} waiting to send
          </button>
        </div>
      </Sheet>

      {/* ---- Cancel a dish the kitchen is cooking ---- */}
      <Sheet open={confirmCancel !== null} onClose={() => setConfirmCancel(null)} title="Cancel this dish?">
        {confirmCancel && (
          <div className="px-4 pb-6 md:px-6">
            <p className="mt-2 font-serif text-2xl leading-snug text-text">
              {confirmCancel.qty} × {confirmCancel.name}
            </p>
            {confirmCancel.modifiers.length > 0 && (
              <p className="text-base text-body">{confirmCancel.modifiers.map((m) => m.name).join(", ")}</p>
            )}
            <p className="mt-4 text-base text-body">
              The kitchen has this and may already be cooking it. Cancelling takes {money(confirmCancel.unitPence * confirmCancel.qty)} off
              the bill and messages the kitchen straight away. It cannot be undone from here.
            </p>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row-reverse">
              <button
                type="button"
                onClick={() => cancel(confirmCancel)}
                className="flex-1 rounded-lg bg-primary px-6 py-5 text-lg font-medium text-on-dark transition-colors hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
              >
                Cancel it, tell the kitchen
              </button>
              <button
                type="button"
                onClick={() => setConfirmCancel(null)}
                className="flex-1 rounded-lg border border-sand px-6 py-5 text-lg font-medium text-text transition-colors hover:bg-sand/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
              >
                Keep it
              </button>
            </div>
          </div>
        )}
      </Sheet>

      {/* ---- Close the table ---- */}
      <Sheet open={confirmClose} onClose={() => setConfirmClose(false)} title={`Close ${tab.tableName}?`}>
        <div className="px-4 pb-6 md:px-6">
          <p className="mt-2 text-base text-body">The bill to read out:</p>
          <p className="font-serif text-6xl leading-none tracking-tight tabular-nums text-text">{money(billPence)}</p>
          <p className="mt-4 text-base text-body">
            Take the money at the till as usual — nothing is charged here. The table comes off the floor and
            anything ordered after this starts a new tab.
          </p>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row-reverse">
            <button
              type="button"
              onClick={close}
              className="flex-1 rounded-lg bg-text px-6 py-5 text-lg font-medium text-on-dark transition-colors hover:bg-text/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
            >
              Close the table
            </button>
            <button
              type="button"
              onClick={() => setConfirmClose(false)}
              className="flex-1 rounded-lg border border-sand px-6 py-5 text-lg font-medium text-text transition-colors hover:bg-sand/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
            >
              Not yet
            </button>
          </div>
        </div>
      </Sheet>
    </div>
  );
}

/* ---------------------------------------------------------------------- */

/** A line the kitchen has. No stepper, no note, no bin — only Cancel. */
function SentRow({ line, busy, onCancel }: { line: TabLine; busy: boolean; onCancel: () => void }) {
  const voided = line.voidedAt !== null;
  return (
    <li className="flex items-start gap-3 px-4 py-4">
      <span className="w-7 shrink-0 text-[17px] font-semibold tabular-nums text-body">{line.qty}</span>
      <span className="min-w-0 flex-1">
        <span className={`block text-[17px] font-medium leading-snug ${voided ? "text-body line-through" : "text-text"}`}>
          {line.name}
        </span>
        {line.modifiers.length > 0 && (
          <span className="block text-sm text-body">{line.modifiers.map((m) => m.name).join(", ")}</span>
        )}
        {line.notes && <span className="block text-sm italic text-body">{line.notes}</span>}
        {voided && (
          // “Told” is a claim about a message that may never have gone, so it
          // is made only from the timestamp that proves it. With no proof
          // the row says it was cancelled and nothing more; the banner
          // above, not this line, is what sends somebody to the pass.
          <span className="mt-1 block text-sm font-medium text-[#6b5418]">
            {line.voidNotifiedAt ? "Cancelled · kitchen told" : "Cancelled"}
          </span>
        )}
      </span>
      <span className={`shrink-0 text-base tabular-nums ${voided ? "text-body line-through" : "text-text"}`}>
        {money(line.unitPence * line.qty)}
      </span>
      {!voided && (
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="shrink-0 rounded-lg border border-sand px-4 py-2.5 text-sm font-medium text-body transition-colors hover:border-primary/40 hover:bg-primary/5 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass disabled:cursor-not-allowed disabled:opacity-50"
        >
          Cancel
        </button>
      )}
    </li>
  );
}

/** A line the kitchen has not seen. Everything about it is the waiter's. */
function UnsentRow({ line, onChange }: { line: TabLine; onChange: (qty: number, notes: string) => void }) {
  const notes = line.notes ?? "";
  return (
    <li className="px-4 py-4">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-[17px] font-medium leading-snug text-text">{line.name}</p>
          {line.modifiers.length > 0 && (
            <p className="text-sm text-body">{line.modifiers.map((m) => m.name).join(", ")}</p>
          )}
        </div>
        <span className="shrink-0 text-base tabular-nums text-text">{money(line.unitPence * line.qty)}</span>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <div className="inline-flex items-center rounded-lg border border-sand">
          <StepButton label={`One fewer ${line.name}`} onClick={() => onChange(line.qty - 1, notes)}>
            <Minus className="h-5 w-5" />
          </StepButton>
          <span className="w-10 text-center text-lg font-semibold tabular-nums text-text">{line.qty}</span>
          <StepButton label={`One more ${line.name}`} onClick={() => onChange(line.qty + 1, notes)}>
            <Plus className="h-5 w-5" />
          </StepButton>
        </div>
        <input
          value={notes}
          onChange={(e) => onChange(line.qty, e.target.value)}
          placeholder="No chilli, on the side…"
          aria-label={`Note for ${line.name}`}
          className="min-w-0 flex-1 rounded-lg border border-sand bg-surface px-3 py-3 text-base text-text placeholder:text-body/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
        />
        <StepButton label={`Remove ${line.name}`} onClick={() => onChange(0, notes)}>
          <Trash2 className="h-5 w-5" />
        </StepButton>
      </div>
    </li>
  );
}

/** 19:42, in the restaurant's own clock. */
function timeOf(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
}
