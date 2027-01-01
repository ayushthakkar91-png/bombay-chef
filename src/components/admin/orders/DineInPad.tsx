"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Search, Minus, Plus, Trash2, Check, Printer, Delete, X } from "lucide-react";

import type { OrderingMenu, OrderMenuItem, OrderModifier } from "@/lib/repositories/ordering-menu";
import type { CartLineInput } from "@/lib/ordering/types";
import type { PriceResult } from "@/lib/ordering/pricing";
import { money } from "@/lib/format";
import { Spinner } from "@/components/admin/primitives";
import { LocationSwitcher } from "@/components/admin/reservations/LocationSwitcher";
import { priceDineInOrder, placeDineInOrder } from "@/app/admin/_actions/dine-in-orders";

/**
 * The waiter's order pad.
 *
 * Designed for a tablet held in one hand while standing at a table in a dim
 * room, which is why it departs from the phone-order screen rather than
 * reusing its shape:
 *
 *  - The table number is a screen of its own, not a field in a strip. It is
 *    the one fact that cannot be wrong, and on the floor it is always known
 *    before a single dish is.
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

/** A send whose outcome we never learned, and what it was sent with. */
type Attempt = { sig: string; table: string; items: number };

type Props = {
  location: { id: string; slug: string; name: string };
  locations: { id: string; slug: string; name: string }[];
  menu: OrderingMenu;
  takenBy: string;
};

const ALL = "__all__";
const MAX_TABLE_LENGTH = 16;

export function DineInPad({ location, locations, menu, takenBy }: Props) {
  // ---- The table -----------------------------------------------------------
  const [table, setTable] = useState("");
  const [seated, setSeated] = useState(false);

  // ---- The order -----------------------------------------------------------
  const [lines, setLines] = useState<Line[]>([]);
  const [category, setCategory] = useState<string>(ALL);
  const [query, setQuery] = useState("");
  const [choosing, setChoosing] = useState<OrderMenuItem | null>(null);
  const [notes, setNotes] = useState("");
  const [reviewing, setReviewing] = useState(false);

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

  const items = useMemo(() => menu.categories.flatMap((c) => c.items), [menu]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q.length >= 2) {
      const words = q.split(/\s+/);
      return items.filter((i) => words.every((w) => i.name.toLowerCase().includes(w)));
    }
    if (category === ALL) return items;
    return menu.categories.find((c) => c.id === category)?.items ?? [];
  }, [items, menu, query, category]);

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
    setChoosing(null);
  }

  function pick(item: OrderMenuItem) {
    if (locked) return;
    // A dish with a size or a choice of meat cannot go on a ticket without it.
    const required = item.modifierGroups.filter((g) => g.minSelect > 0);
    if (required.length === 0) add(item);
    else setChoosing(item);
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
  const payloadSig = JSON.stringify({ table: table.trim(), lines: wire, notes: notes.trim() });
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
  const readyToSend = !pending && !pricing && lines.length > 0 && table.trim().length > 0 && price?.ok === true;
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
    const attempt: Attempt = { sig: payloadSig, table: table.trim(), items: itemCount };
    setError(null);
    startTransition(async () => {
      try {
        const r = await placeDineInOrder({
          locationId: location.id,
          locationSlug: location.slug,
          tableNumber: table.trim(),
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
    setTable("");
    setSeated(false);
    setLines([]);
    setNotes("");
    setQuery("");
    setCategory(ALL);
    setChoosing(null);
    setPriced({ sig: "", result: null });
  }

  /* ======================= Sent ======================= */
  if (placed) {
    return (
      <div className="mx-auto max-w-md py-10 text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-sand text-text">
          <Check className="h-7 w-7" strokeWidth={2} />
        </div>
        <p className="mt-6 text-lg text-body">Table {placed.table}</p>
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
  if (!seated) {
    const ready = table.trim().length > 0;
    return (
      <div className="mx-auto max-w-sm py-6">
        <div className="flex items-baseline justify-between gap-4">
          <h1 className="font-serif text-3xl leading-tight text-text">Which table?</h1>
          <LocationSwitcher locations={locations} current={location.id} />
        </div>
        <p className="mt-2 text-sm text-body">The order prints in the {location.name} kitchen. Nothing is charged here.</p>

        <input
          value={table}
          onChange={(e) => setTable(e.target.value.slice(0, MAX_TABLE_LENGTH))}
          onKeyDown={(e) => { if (e.key === "Enter" && ready) setSeated(true); }}
          aria-label="Table number"
          placeholder="—"
          maxLength={MAX_TABLE_LENGTH}
          className="mt-7 w-full rounded-lg border border-sand bg-surface px-4 py-5 text-center font-serif text-5xl tabular-nums text-text placeholder:text-body/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
        />

        <div className="mt-4 grid grid-cols-3 gap-3">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
            <KeypadKey key={d} onClick={() => setTable((t) => (t + d).slice(0, MAX_TABLE_LENGTH))}>{d}</KeypadKey>
          ))}
          <KeypadKey onClick={() => setTable("")} label="Clear table number">
            <span className="text-base font-medium text-body">Clear</span>
          </KeypadKey>
          <KeypadKey onClick={() => setTable((t) => (t + "0").slice(0, MAX_TABLE_LENGTH))}>0</KeypadKey>
          <KeypadKey onClick={() => setTable((t) => t.slice(0, -1))} label="Delete last character">
            <Delete className="h-6 w-6 text-body" strokeWidth={1.75} />
          </KeypadKey>
        </div>

        <button
          type="button"
          disabled={!ready}
          onClick={() => setSeated(true)}
          className="mt-5 w-full rounded-lg bg-text px-6 py-5 text-lg font-medium text-on-dark transition-colors hover:bg-text/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-bg disabled:cursor-not-allowed disabled:bg-sand disabled:text-body/60"
        >
          Start order
        </button>
        <p className="mt-3 text-center text-xs text-body">Letters are fine — tap the box above to type.</p>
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
          <h1 className="font-serif text-3xl leading-tight text-text">Table {table}</h1>
        </div>
        <button
          type="button"
          onClick={() => setSeated(false)}
          disabled={locked}
          className="rounded-lg border border-sand px-4 py-3 text-base text-body transition-colors hover:bg-sand/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass disabled:cursor-not-allowed disabled:opacity-50"
        >
          Change
        </button>
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-body" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && shown[0] && query.trim().length >= 2) { e.preventDefault(); pick(shown[0]); setQuery(""); }
            if (e.key === "Escape") setQuery("");
          }}
          placeholder="Search dishes"
          autoComplete="off"
          aria-label="Search dishes"
          className="w-full rounded-lg border border-sand bg-surface py-4 pl-12 pr-4 text-lg text-text placeholder:text-body/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
        />
      </div>

      {/* Courses. A scrolling row, because a tablet held upright has no room
          for a rail down the side. */}
      <div className="-mx-4 mt-4 flex gap-2 overflow-x-auto px-4 pb-1 hide-scrollbar md:-mx-8 md:px-8" role="group" aria-label="Menu sections">
        <CourseTab active={category === ALL && !query} onClick={() => { setCategory(ALL); setQuery(""); }}>
          Everything
        </CourseTab>
        {menu.categories.map((c) => (
          <CourseTab key={c.id} active={category === c.id && !query} onClick={() => { setCategory(c.id); setQuery(""); }}>
            {c.title}
          </CourseTab>
        ))}
      </div>

      {/* Dishes */}
      {shown.length === 0 ? (
        <p className="mt-10 text-center text-base text-body">Nothing matches “{query.trim()}”.</p>
      ) : (
        <ul className="mt-4 grid gap-2 lg:grid-cols-2">
          {shown.map((m) => {
            const onOrder = lines.filter((l) => l.item.id === m.id).reduce((s, l) => s + l.qty, 0);
            const needsChoice = m.modifierGroups.some((g) => g.minSelect > 0);
            return (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => pick(m)}
                  disabled={locked}
                  className="flex min-h-[4.5rem] w-full items-center gap-4 rounded-lg border border-sand bg-surface px-4 py-3 text-left transition-colors hover:bg-sand/40 active:bg-sand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass disabled:cursor-not-allowed disabled:opacity-50 motion-safe:active:scale-[0.995]"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-[17px] font-medium leading-snug text-text">{m.name}</span>
                    <span className="mt-0.5 block text-sm tabular-nums text-body">
                      {money(m.pricePence)}
                      {needsChoice && " · choose"}
                    </span>
                  </span>
                  {onOrder > 0 && (
                    <span className="flex h-8 min-w-8 shrink-0 items-center justify-center rounded-full bg-text px-2 text-sm font-semibold tabular-nums text-on-dark">
                      {onOrder}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}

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

      {/* ---- Choose a size / a choice the ticket cannot do without ---- */}
      <Sheet
        open={choosing !== null}
        onClose={() => setChoosing(null)}
        title={choosing ? choosing.name : ""}
      >
        <div className="grid gap-2 px-4 pb-6 sm:grid-cols-2 md:px-6">
          {choosing !== null && choosing.modifierGroups
            .filter((g) => g.minSelect > 0)
            .flatMap((g) => g.options)
            .map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => add(choosing, [o])}
                className="flex min-h-[4rem] items-center justify-between gap-3 rounded-lg border border-sand bg-surface px-4 py-3 text-left text-[17px] font-medium text-text transition-colors hover:bg-sand/40 active:bg-sand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
              >
                {o.name}
                {o.priceDeltaPence > 0 && <span className="text-sm font-normal tabular-nums text-body">+{money(o.priceDeltaPence)}</span>}
              </button>
            ))}
        </div>
      </Sheet>

      {/* ---- The order, in full ---- */}
      <Sheet open={reviewing} onClose={() => setReviewing(false)} title={`Table ${table}`}>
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

/* ---------------------------------------------------------------------- */

/**
 * The one dead end the pad cannot resolve on its own: an order that was sent
 * once with no reply. Only a human looking at Live orders knows whether the
 * kitchen has it, so the screen says exactly that and offers the one honest
 * way out rather than guessing on the waiter's behalf.
 */
function StrandedNotice({
  attempt,
  byEdit,
  sending,
  canSend,
  onFound,
  onSendAnyway,
  className,
}: {
  attempt: Attempt;
  byEdit: boolean;
  sending: boolean;
  canSend: boolean;
  onFound: () => void;
  onSendAnyway: () => void;
  className?: string;
}) {
  const action = "flex-1 rounded-lg border border-brass/60 px-4 py-3.5 text-center font-medium transition-colors hover:bg-brass/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass disabled:cursor-not-allowed disabled:opacity-50";
  return (
    <div role="alert" className={`rounded-lg border border-brass/50 bg-brass/10 px-4 py-3 text-sm text-[#6b5418] ${className ?? ""}`}>
      <p>
        <strong className="font-semibold">Table {attempt.table}</strong> — {attempt.items} item
        {attempt.items === 1 ? "" : "s"} — was sent and no reply came back.{" "}
        {byEdit
          ? "The order has changed since, so sending again could hand back that attempt’s number while these dishes never reach the kitchen."
          : "Sending it again was refused, which can mean it is already with the kitchen."}
      </p>
      <p className="mt-1">
        Open{" "}
        <a href="/admin/orders/live" target="_blank" rel="noopener" className="font-medium underline underline-offset-2">
          Live orders
        </a>{" "}
        and look for table {attempt.table}.
      </p>
      {/* One tap, one whole outcome. Each button is a claim about what the
          waiter has just seen, and does everything that claim implies. */}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <button type="button" onClick={onFound} disabled={sending} className={action}>
          It is there — clear for the next table
        </button>
        <button type="button" onClick={onSendAnyway} disabled={sending || !canSend} className={action}>
          {sending ? "Sending…" : "It is not there — send it now"}
        </button>
      </div>
    </div>
  );
}

function KeypadKey({ children, onClick, label }: { children: React.ReactNode; onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="flex h-16 items-center justify-center rounded-lg border border-sand bg-surface text-2xl font-medium tabular-nums text-text transition-colors hover:bg-sand/50 active:bg-sand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
    >
      {children}
    </button>
  );
}

function CourseTab({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`shrink-0 whitespace-nowrap rounded-lg px-4 py-3 text-base font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass ${
        active ? "bg-text text-on-dark" : "border border-sand bg-surface text-body hover:bg-sand/50"
      }`}
    >
      {children}
    </button>
  );
}

function StepButton({ children, onClick, label, disabled }: { children: React.ReactNode; onClick: () => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="flex h-12 w-12 items-center justify-center rounded-lg text-body transition-colors hover:bg-sand/60 hover:text-text active:bg-sand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  );
}

/**
 * A sheet off the bottom edge. Native <dialog> rather than a positioned div:
 * it gets the top layer (so nothing clips it), a focus trap and Escape for
 * free, which a hand-rolled overlay has to earn one bug at a time.
 */
function Sheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    else if (!open && d.open) d.close();
  }, [open]);

  // The backdrop colour is literal rather than a token: ::backdrop only
  // inherits custom properties on newer engines, and a tablet on an older one
  // would get no dim behind the sheet at all.
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-label={title}
      className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[88vh] w-full max-w-none overflow-y-auto rounded-t-2xl border-t border-sand bg-surface p-0 text-text backdrop:bg-[rgba(43,36,29,0.5)]"
    >
      <div className="sticky top-0 flex items-center justify-between gap-4 border-b border-sand bg-surface px-4 py-3 md:px-6">
        <h2 className="font-serif text-2xl leading-tight text-text">{title}</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="flex h-12 w-12 items-center justify-center rounded-lg text-body transition-colors hover:bg-sand/60 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
        >
          <X className="h-6 w-6" />
        </button>
      </div>
      {children}
    </dialog>
  );
}
