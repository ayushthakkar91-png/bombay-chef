"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { Minus, Plus, Trash2, Check, Printer, ArrowLeft } from "lucide-react";

import type { OrderingMenu, OrderMenuItem, OrderModifier } from "@/lib/repositories/ordering-menu";
import type { FloorTable } from "@/lib/repositories/dine-in-tabs";
import type { CartLineInput } from "@/lib/ordering/types";
import type { PriceResult } from "@/lib/ordering/pricing";
import { money } from "@/lib/format";
import { Spinner } from "@/components/admin/primitives";
import { LocationSwitcher } from "@/components/admin/reservations/LocationSwitcher";
import { priceDineInOrder, placeDineInOrder } from "@/app/admin/_actions/dine-in-orders";
import { MenuBrowser } from "./MenuBrowser";
import { TablePicker } from "./TablePicker";
import { Sheet, StepButton, StrandedNotice, type Attempt } from "./pad-ui";

/**
 * The waiter's order pad.
 *
 * Designed for a tablet held in one hand while standing at a table in a dim
 * room, which is why it departs from the phone-order screen rather than
 * reusing its shape:
 *
 *  - The table is a screen of its own, not a field in a strip. It is the one
 *    fact that cannot be wrong, and on the floor it is always known before a
 *    single dish is. It is tapped from the branch’s real tables rather than
 *    typed, so the ticket can only ever carry a name the kitchen knows.
 *  - Dishes are full-width rows, one or two columns, not a four-up grid of
 *    small cards. A mis-tap that sends the wrong dish to the kitchen costs
 *    far more than a scroll.
 *  - The running order lives in a sheet reached from a bar pinned at the
 *    bottom, where a thumb already is, instead of a sidebar at eye level.
 *
 * Colour carries meaning only: the house maroon marks the one irreversible
 * act (sending), brass marks a warning. Everything else is sand and ink.
 */

type Line = {
  /**
   * Unique per line, never reused. The merge signature below is NOT an
   * identity: two kormas are two lines the moment one of them carries a note,
   * and keying edits off the signature meant "no nuts" typed on one landed on
   * both — and the stepper and the bin moved both too.
   */
  id: string;
  /** Same dish, same options: what a second tap is allowed to merge into. */
  sig: string;
  item: OrderMenuItem;
  modifiers: OrderModifier[];
  qty: number;
  notes: string;
};

type Props = {
  location: { id: string; slug: string; name: string };
  locations: { id: string; slug: string; name: string }[];
  menu: OrderingMenu;
  /** The branch’s own tables. The only names this pad will put on a ticket. */
  tables: FloorTable[];
  takenBy: string;
};

export function DineInPad({ location, locations, menu, tables, takenBy }: Props) {
  // ---- The table -----------------------------------------------------------
  // Null until one is tapped. The whole object and not just its name: the
  // name is what goes on the ticket, the id is what identifies the table.
  const [table, setTable] = useState<FloorTable | null>(null);

  // ---- The order -----------------------------------------------------------
  const [lines, setLines] = useState<Line[]>([]);
  const [notes, setNotes] = useState("");
  const [reviewing, setReviewing] = useState(false);
  // MenuBrowser keeps its own search and course inside it, which is right
  // until "Next table" has to forget them too. Remounting it is the only
  // honest reset: reaching in to clear its state would make it ours again.
  const [browserKey, setBrowserKey] = useState(0);

  // The last server price and the lines it was for. "Still pricing" is the gap
  // between the two, derived rather than stored.
  const [priced, setPriced] = useState<{ sig: string; result: PriceResult | null }>({ sig: "", result: null });
  // Bumped to ask the server again after the call itself failed.
  const [priceAttempt, setPriceAttempt] = useState(0);

  // ---- Sending -------------------------------------------------------------
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [placed, setPlaced] = useState<{ code: string; dailySeq: number | null; totalPence: number; table: string } | null>(null);
  // One key per attempt. A double-tap sends the same key and the server hands
  // back the one order; a new attempt after a failure needs a new key, or the
  // server would answer "already placed" to an order that never was.
  const attemptKey = useRef<string>(crypto.randomUUID());
  /**
   * Set when a send's outcome is UNKNOWN — the request left but no reply came
   * back — and holds exactly what was sent with the frozen key.
   *
   * Two things hang off it. The key stops being regenerated, because the
   * server may still be finishing that first request and a fresh key would
   * print a second ticket. And if the waiter then changes the table or the
   * dishes, the frozen key no longer stands for what is on screen: sending it
   * would hand back the OLD order's code and total under the NEW table number
   * while the new dishes never reach the kitchen. So that combination is
   * blocked until somebody has looked at Live orders.
   *
   * It holds the table and the item count AS SENT, not as they are on screen:
   * the waiter is being told to go and look for a specific order, and after
   * they correct the table from 12 to 14 the thing to look for is still 12.
   *
   * The ref is what the async send reads; the state is what the screen reads.
   */
  const unresolved = useRef<Attempt | null>(null);
  const [unresolvedAttempt, setUnresolvedAttempt] = useState<Attempt | null>(null);
  // useTransition's flag lands a tick after the click. A second tap inside
  // that tick would start a second send, so the guard is a ref, not state.
  const sending = useRef(false);

  const wire: CartLineInput[] = useMemo(
    () =>
      lines.map((l) => ({
        itemId: l.item.id,
        modifierIds: l.modifiers.map((m) => m.id),
        modifierNames: l.modifiers.map((m) => m.name),
        qty: l.qty,
        notes: l.notes || undefined,
      })),
    [lines],
  );

  // Server totals as the order changes. Debounced, so a burst of taps is one
  // round trip rather than five.
  const priceSig = JSON.stringify(wire);
  useEffect(() => {
    if (wire.length === 0) return;
    let cancelled = false;
    const t = setTimeout(() => {
      priceDineInOrder({ locationId: location.id, locationSlug: location.slug, lines: wire })
        .then((r) => { if (!cancelled) setPriced({ sig: priceSig, result: r }); })
        .catch(() => { if (!cancelled) setPriced({ sig: priceSig, result: null }); });
    }, 200);
    return () => { cancelled = true; clearTimeout(t); };
    // priceSig encodes every line used above; priceAttempt is the retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [priceSig, priceAttempt, location.id, location.slug]);

  const price = wire.length > 0 ? priced.result : null;
  const pricing = wire.length > 0 && priced.sig !== priceSig;
  // The call itself failed. Without a way back the screen sits on "—" with
  // Send greyed out and no way to ask again short of changing the order.
  const priceUnavailable = wire.length > 0 && !pricing && priced.result === null;

  function retryPricing() {
    setPriced({ sig: "", result: null });
    setPriceAttempt((n) => n + 1);
  }
  const itemCount = lines.reduce((s, l) => s + l.qty, 0);

  // ---- Building the order --------------------------------------------------
  // Nothing may change while a send is in flight: the payload has already left,
  // so a dish tapped now would never reach the kitchen and "Next table" would
  // wipe it without trace.
  const locked = pending;

  function add(item: OrderMenuItem, modifiers: OrderModifier[] = []) {
    if (locked) return;
    const sig = item.id + "|" + modifiers.map((m) => m.id).join(",");
    setLines((prev) => {
      const i = prev.findIndex((l) => l.sig === sig && !l.notes);
      if (i >= 0) return prev.map((l, j) => (j === i ? { ...l, qty: l.qty + 1 } : l));
      return [...prev, { id: crypto.randomUUID(), sig, item, modifiers, qty: 1, notes: "" }];
    });
  }

  function setQty(id: string, qty: number) {
    if (locked) return;
    setLines((prev) => (qty <= 0 ? prev.filter((l) => l.id !== id) : prev.map((l) => (l.id === id ? { ...l, qty } : l))));
  }

  function setLineNote(id: string, note: string) {
    if (locked) return;
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, notes: note } : l)));
  }

  // ---- Sending -------------------------------------------------------------
  /** Everything the key would stand for. Compared against a frozen attempt. */
  const payloadSig = JSON.stringify({ table: table?.id ?? "", lines: wire, notes: notes.trim() });
  /** An unknown outcome, and the order has changed since. Nobody may send. */
  const strandedByEdit = unresolvedAttempt !== null && unresolvedAttempt.sig !== payloadSig;
  /**
   * An unknown outcome whose retry the server then refused. That answer is
   * ambiguous in exactly the wrong way: it means either the first request is
   * still running, or it ended up cancelled. Retrying the frozen key can only
   * repeat the refusal, and minting a new one risks the second ticket, so the
   * screen stops and asks for a human to look.
   */
  const [strandedStuck, setStrandedStuck] = useState(false);
  const blocked = strandedByEdit || strandedStuck;

  /** Enough on screen to be worth sending, whatever the stranded state says. */
  const readyToSend = !pending && !pricing && lines.length > 0 && table !== null && price?.ok === true;
  const canSend = readyToSend && !blocked;

  /**
   * `override` is the waiter telling us the earlier attempt is not in Live
   * orders. It clears the freeze and mints a key in the same breath as the
   * send, so one tap is one whole action — an unlock that leaves a second tap
   * implied is how somebody walks away from a kitchen that got nothing.
   */
  function send(override = false) {
    if (sending.current) return;
    if (override ? !readyToSend : !canSend) return;
    sending.current = true;
    if (override) {
      unresolved.current = null;
      setUnresolvedAttempt(null);
      setStrandedStuck(false);
      attemptKey.current = crypto.randomUUID();
    }
    const attempt: Attempt = { sig: payloadSig, table: table?.name ?? "", items: itemCount };
    setError(null);
    startTransition(async () => {
      try {
        const r = await placeDineInOrder({
          locationId: location.id,
          locationSlug: location.slug,
          // The branch’s own name for the table, which is what the server
          // already prints as "Table {name}" on the kitchen ticket.
          tableNumber: table?.name ?? "",
          lines: wire,
          notes: notes.trim() || undefined,
          idempotencyKey: attemptKey.current,
        });
        if (r.ok) {
          unresolved.current = null;
          setUnresolvedAttempt(null);
          setStrandedStuck(false);
          // The sheet is not closed here: `placed` swaps the whole pad for the
          // confirmation, which unmounts it, and nextTable clears the flag
          // before the pad comes back. One place closes the sheet, not two.
          setPlaced({ ...r, table: attempt.table });
        } else {
          setError(r.error);
          // The server answered, so nothing of ours is live in the kitchen —
          // the order was either never created or cancelled — and a fresh key
          // is what makes "try again" a real retry rather than a replay of the
          // answer just given.
          //
          // Unless an earlier attempt's outcome is still unknown. Then this
          // failure can be the server refusing a key whose first request has
          // not finished yet, and a fresh key would be the duplicate ticket
          // the key exists to prevent. Keep it frozen.
          if (unresolved.current === null) attemptKey.current = crypto.randomUUID();
          else setStrandedStuck(true);
        }
      } catch {
        // The tablet lost the room's wifi part-way through. We do not know
        // whether the kitchen got it, which is a different thing from knowing
        // it did not: freeze the key and what it was sent with.
        unresolved.current = attempt;
        setUnresolvedAttempt(attempt);
        setError("Could not reach the kitchen. Tap send again — the same order will not be sent twice.");
      } finally {
        sending.current = false;
      }
    });
  }

  /** A second round for the same table is deliberately a new order and a new
   *  ticket, so everything resets — including the table. It is also the exit
   *  from a stranded attempt the waiter has found in Live orders: that order
   *  is with the kitchen, so this pad's work on it is done. */
  function nextTable() {
    attemptKey.current = crypto.randomUUID();
    unresolved.current = null;
    setUnresolvedAttempt(null);
    setStrandedStuck(false);
    setPlaced(null);
    setError(null);
    // An open review sheet is part of what "clear for the next table" means.
    // Leaving it to the caller worked only while the one caller happened to
    // have closed it already; from the sheet itself it survived the reset and
    // reopened, empty, over the next table's menu.
    setReviewing(false);
    setTable(null);
    setLines([]);
    setNotes("");
    setBrowserKey((n) => n + 1);
    setPriced({ sig: "", result: null });
  }

  /* ======================= Sent ======================= */
  if (placed) {
    return (
      <div className="mx-auto max-w-md py-10 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-sand text-text">
          <Check className="h-7 w-7" strokeWidth={2} />
        </div>
        <p className="mt-6 text-lg text-body">{placed.table}</p>
        {placed.dailySeq != null && (
          <p className="font-serif text-6xl leading-none tracking-tight text-text">Order {placed.dailySeq}</p>
        )}
        <p className="mt-4 text-lg font-medium tabular-nums text-text">{money(placed.totalPence)}</p>
        <p className="mt-1 text-sm text-body">#{placed.code} · settled at the till</p>
        <p className="mt-6 flex items-center justify-center gap-2 text-sm text-body">
          <Printer className="h-4 w-4" /> Printing in the {location.name} kitchen now.
        </p>
        <button
          type="button"
          autoFocus
          onClick={nextTable}
          className="mt-8 w-full rounded-lg bg-text px-6 py-5 text-lg font-medium text-on-dark transition-colors hover:bg-text/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
        >
          Next table
        </button>
      </div>
    );
  }

  /* ======================= Which table ======================= */
  if (table === null) {
    return (
      <div className="py-2">
        <div className="flex items-baseline justify-between gap-4">
          <h1 className="font-serif text-3xl leading-tight text-text">Which table?</h1>
          <LocationSwitcher locations={locations} current={location.id} />
        </div>
        <p className="mt-2 mb-5 text-sm text-body">
          The order prints in the {location.name} kitchen. Nothing is charged here.
        </p>

        {/* Tapped, not typed. The branch’s real tables are the only names the
            kitchen, the bookings diary and this pad all agree on. */}
        <TablePicker tables={tables} onPick={setTable} locationName={location.name} />

        {tables.length > 0 && (
          <p className="mt-5 text-center text-sm text-body">
            Running a tab across the evening instead?{" "}
            <Link href="/admin/orders/tables" className="font-medium text-text underline underline-offset-2">
              Open the floor
            </Link>
            .
          </p>
        )}
      </div>
    );
  }

  /* ======================= The pad ======================= */
  return (
    <div className="pb-4">
      {/* Which table this is, stated once and always visible. */}
      <div className="mb-5 flex items-center justify-between gap-4 border-b border-sand pb-4">
        <div>
          <p className="text-xs uppercase tracking-widest text-body">{location.name}</p>
          <h1 className="font-serif text-3xl leading-tight text-text">{table.name}</h1>
        </div>
        <button
          type="button"
          onClick={() => setTable(null)}
          disabled={locked}
          className="inline-flex items-center gap-2 rounded-lg border border-sand px-4 py-3 text-base text-body transition-colors hover:bg-sand/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass disabled:cursor-not-allowed disabled:opacity-50"
        >
          <ArrowLeft className="h-5 w-5" /> Change
        </button>
      </div>

      <MenuBrowser
        key={browserKey}
        menu={menu}
        disabled={locked}
        countFor={(itemId) => lines.filter((l) => l.item.id === itemId).reduce((s, l) => s + l.qty, 0)}
        onPick={add}
      />

      {/* The running order, pinned where a thumb already is. */}
      <div className="sticky bottom-0 -mx-4 mt-5 border-t border-sand bg-surface px-4 py-3 md:-mx-8 md:px-8">
        {error && !blocked && (
          <p role="alert" className="mb-3 rounded-lg border border-brass/50 bg-brass/10 px-4 py-3 text-sm text-[#6b5418]">
            {error}
          </p>
        )}
        {blocked && unresolvedAttempt && (
          <StrandedNotice attempt={unresolvedAttempt} byEdit={strandedByEdit} sending={pending} canSend={readyToSend} onFound={nextTable} onSendAnyway={() => send(true)} className="mb-3" />
        )}
        {priceUnavailable && (
          <div role="alert" className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border border-brass/50 bg-brass/10 px-4 py-3 text-sm text-[#6b5418]">
            <span>The total could not be worked out.</span>
            <button
              type="button"
              onClick={retryPricing}
              className="rounded-lg border border-brass/60 px-4 py-2.5 font-medium transition-colors hover:bg-brass/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
            >
              Try again
            </button>
          </div>
        )}
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setReviewing(true)}
            disabled={lines.length === 0}
            className="min-w-0 flex-1 rounded-lg border border-sand px-4 py-3 text-left transition-colors hover:bg-sand/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span className="block text-sm text-body">
              {itemCount === 0 ? "Nothing yet" : `${itemCount} item${itemCount === 1 ? "" : "s"} · review`}
            </span>
            <span className="block text-2xl font-medium tabular-nums leading-tight text-text">
              {pricing ? <Spinner /> : price?.ok ? money(price.totalPence) : "—"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => send()}
            disabled={!canSend}
            aria-busy={pending}
            className="shrink-0 rounded-lg bg-primary px-7 py-5 text-lg font-medium text-on-dark transition-colors hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:bg-sand disabled:text-body/70"
          >
            {pending ? <span className="inline-flex items-center gap-2"><Spinner /> Sending…</span> : "Send to kitchen"}
          </button>
        </div>
        {price && !price.ok && (
          <p role="alert" className="mt-2 text-sm text-[#6b5418]">{price.error}</p>
        )}
      </div>

      {/* ---- The order, in full ---- */}
      <Sheet open={reviewing} onClose={() => setReviewing(false)} title={table.name}>
        <div className="px-4 pb-6 md:px-6">
          {lines.length === 0 ? (
            <p className="py-6 text-base text-body">Nothing on this order yet.</p>
          ) : (
            <ul className="divide-y divide-sand">
              {lines.map((l) => (
                <li key={l.id} className="py-4">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="text-[17px] font-medium leading-snug text-text">{l.item.name}</p>
                      {l.modifiers.length > 0 && (
                        <p className="text-sm text-body">{l.modifiers.map((m) => m.name).join(", ")}</p>
                      )}
                    </div>
                    <span className="shrink-0 text-base tabular-nums text-text">
                      {money((l.item.pricePence + l.modifiers.reduce((s, m) => s + m.priceDeltaPence, 0)) * l.qty)}
                    </span>
                  </div>
                  <div className="mt-3 flex items-center gap-3">
                    <div className="inline-flex items-center rounded-lg border border-sand">
                      <StepButton label={`One fewer ${l.item.name}`} disabled={locked} onClick={() => setQty(l.id, l.qty - 1)}>
                        <Minus className="h-5 w-5" />
                      </StepButton>
                      <span className="w-10 text-center text-lg font-semibold tabular-nums text-text">{l.qty}</span>
                      <StepButton label={`One more ${l.item.name}`} disabled={locked} onClick={() => setQty(l.id, l.qty + 1)}>
                        <Plus className="h-5 w-5" />
                      </StepButton>
                    </div>
                    <input
                      value={l.notes}
                      onChange={(e) => setLineNote(l.id, e.target.value)}
                      placeholder="No chilli, on the side…"
                      aria-label={`Note for ${l.item.name}`}
                      readOnly={locked}
                      className="min-w-0 flex-1 read-only:opacity-60 rounded-lg border border-sand bg-surface px-3 py-3 text-base text-text placeholder:text-body/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
                    />
                    <StepButton label={`Remove ${l.item.name}`} disabled={locked} onClick={() => setQty(l.id, 0)}>
                      <Trash2 className="h-5 w-5" />
                    </StepButton>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Note for the whole table — allergy, serve together…"
            aria-label="Note for the whole order"
            readOnly={locked}
            className="mt-5 min-h-20 w-full read-only:opacity-60 resize-y rounded-lg border border-sand bg-surface px-4 py-3 text-base text-text placeholder:text-body/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
          />

          <div className="mt-5 flex items-baseline justify-between border-t border-sand pt-4">
            <span className="text-base text-body">Total</span>
            <span className="font-serif text-3xl tabular-nums text-text">
              {pricing ? <Spinner /> : price?.ok ? money(price.totalPence) : "—"}
            </span>
          </div>
          {price?.ok && <p className="mt-1 text-right text-sm text-body">Ready in about {price.etaMin} min.</p>}
          {price && !price.ok && <p role="alert" className="mt-2 text-sm text-[#6b5418]">{price.error}</p>}
          {priceUnavailable && (
            <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-brass/50 bg-brass/10 px-4 py-3 text-sm text-[#6b5418]">
              <span>The total could not be worked out.</span>
              <button
                type="button"
                onClick={retryPricing}
                className="rounded-lg border border-brass/60 px-4 py-2.5 font-medium transition-colors hover:bg-brass/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
              >
                Try again
              </button>
            </div>
          )}
          {blocked && unresolvedAttempt ? (
            <StrandedNotice attempt={unresolvedAttempt} byEdit={strandedByEdit} sending={pending} canSend={readyToSend} onFound={nextTable} onSendAnyway={() => send(true)} className="mt-4" />
          ) : (
            error && (
              <p role="alert" className="mt-4 rounded-lg border border-brass/50 bg-brass/10 px-4 py-3 text-sm text-[#6b5418]">
                {error}
              </p>
            )
          )}

          <button
            type="button"
            onClick={() => send()}
            disabled={!canSend}
            aria-busy={pending}
            className="mt-5 w-full rounded-lg bg-primary px-6 py-5 text-lg font-medium text-on-dark transition-colors hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:bg-sand disabled:text-body/70"
          >
            {pending ? <span className="inline-flex items-center gap-2"><Spinner /> Sending…</span> : "Send to kitchen"}
          </button>
          <p className="mt-3 text-center text-sm text-body">
            Taken by {takenBy}. The bill is settled at the till.
          </p>
        </div>
      </Sheet>
    </div>
  );
}
