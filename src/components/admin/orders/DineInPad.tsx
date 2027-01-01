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
  key: string;
  item: OrderMenuItem;
  modifiers: OrderModifier[];
  qty: number;
  notes: string;
};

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

  // ---- Sending -------------------------------------------------------------
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [placed, setPlaced] = useState<{ code: string; dailySeq: number | null; totalPence: number; table: string } | null>(null);
  // One key per attempt. A double-tap sends the same key and the server hands
  // back the one order; a new attempt after a failure needs a new key, or the
  // server would answer "already placed" to an order that never was.
  const attemptKey = useRef<string>(crypto.randomUUID());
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
    // priceSig encodes every line used above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [priceSig, location.id, location.slug]);

  const price = wire.length > 0 ? priced.result : null;
  const pricing = wire.length > 0 && priced.sig !== priceSig;
  const itemCount = lines.reduce((s, l) => s + l.qty, 0);

  // ---- Building the order --------------------------------------------------
  function add(item: OrderMenuItem, modifiers: OrderModifier[] = []) {
    const key = item.id + "|" + modifiers.map((m) => m.id).join(",");
    setLines((prev) => {
      const i = prev.findIndex((l) => l.key === key && !l.notes);
      if (i >= 0) return prev.map((l, j) => (j === i ? { ...l, qty: l.qty + 1 } : l));
      return [...prev, { key, item, modifiers, qty: 1, notes: "" }];
    });
    setChoosing(null);
  }

  function pick(item: OrderMenuItem) {
    // A dish with a size or a choice of meat cannot go on a ticket without it.
    const required = item.modifierGroups.filter((g) => g.minSelect > 0);
    if (required.length === 0) add(item);
    else setChoosing(item);
  }

  function setQty(key: string, qty: number) {
    setLines((prev) => (qty <= 0 ? prev.filter((l) => l.key !== key) : prev.map((l) => (l.key === key ? { ...l, qty } : l))));
  }

  // ---- Sending -------------------------------------------------------------
  const canSend = !pending && !pricing && lines.length > 0 && table.trim().length > 0 && price?.ok === true;

  function send() {
    if (sending.current || !canSend) return;
    sending.current = true;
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
          setReviewing(false);
          setPlaced({ ...r, table: table.trim() });
        } else {
          setError(r.error);
          // Nothing is live in the kitchen after a failure — the order was
          // either never created or cancelled by the server. A fresh key is
          // what makes "try again" an actual retry rather than a replay of
          // the answer the server already gave.
          attemptKey.current = crypto.randomUUID();
        }
      } catch {
        // The tablet lost the room's wifi part-way. Unlike the branch above we
        // do NOT know whether the kitchen got it, so the key is kept: tapping
        // send again replays the same key and the server hands back the one
        // order rather than printing a second ticket.
        setError("Could not reach the kitchen. Tap send again — it will not order twice.");
      } finally {
        sending.current = false;
      }
    });
  }

  /** A second round for the same table is deliberately a new order and a new
   *  ticket, so everything resets — including the table. */
  function nextTable() {
    attemptKey.current = crypto.randomUUID();
    setPlaced(null);
    setError(null);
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
          className="mt-8 w-full rounded-lg bg-primary px-6 py-5 text-lg font-medium text-on-dark transition-colors hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 focus-visible:ring-offset-bg"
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
          className="rounded-lg border border-sand px-4 py-3 text-base text-body transition-colors hover:bg-sand/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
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
                  className="flex min-h-[4.5rem] w-full items-center gap-4 rounded-lg border border-sand bg-surface px-4 py-3 text-left transition-colors hover:bg-sand/40 active:bg-sand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass motion-safe:active:scale-[0.995]"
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
        {error && (
          <p role="alert" className="mb-3 rounded-lg border border-brass/50 bg-brass/10 px-4 py-3 text-sm text-[#6b5418]">
            {error}
          </p>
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
            onClick={send}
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
                <li key={l.key} className="py-4">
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
                      <StepButton label={`One fewer ${l.item.name}`} onClick={() => setQty(l.key, l.qty - 1)}>
                        <Minus className="h-5 w-5" />
                      </StepButton>
                      <span className="w-10 text-center text-lg font-semibold tabular-nums text-text">{l.qty}</span>
                      <StepButton label={`One more ${l.item.name}`} onClick={() => setQty(l.key, l.qty + 1)}>
                        <Plus className="h-5 w-5" />
                      </StepButton>
                    </div>
                    <input
                      value={l.notes}
                      onChange={(e) => setLines((prev) => prev.map((x) => (x.key === l.key ? { ...x, notes: e.target.value } : x)))}
                      placeholder="No chilli, on the side…"
                      aria-label={`Note for ${l.item.name}`}
                      className="min-w-0 flex-1 rounded-lg border border-sand bg-surface px-3 py-3 text-base text-text placeholder:text-body/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
                    />
                    <StepButton label={`Remove ${l.item.name}`} onClick={() => setQty(l.key, 0)}>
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
            className="mt-5 min-h-20 w-full resize-y rounded-lg border border-sand bg-surface px-4 py-3 text-base text-text placeholder:text-body/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
          />

          <div className="mt-5 flex items-baseline justify-between border-t border-sand pt-4">
            <span className="text-base text-body">Total</span>
            <span className="font-serif text-3xl tabular-nums text-text">
              {pricing ? <Spinner /> : price?.ok ? money(price.totalPence) : "—"}
            </span>
          </div>
          {price?.ok && <p className="mt-1 text-right text-sm text-body">Ready in about {price.etaMin} min.</p>}
          {price && !price.ok && <p role="alert" className="mt-2 text-sm text-[#6b5418]">{price.error}</p>}
          {error && (
            <p role="alert" className="mt-4 rounded-lg border border-brass/50 bg-brass/10 px-4 py-3 text-sm text-[#6b5418]">
              {error}
            </p>
          )}

          <button
            type="button"
            onClick={send}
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

function StepButton({ children, onClick, label }: { children: React.ReactNode; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="flex h-12 w-12 items-center justify-center rounded-lg text-body transition-colors hover:bg-sand/60 hover:text-text active:bg-sand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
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
