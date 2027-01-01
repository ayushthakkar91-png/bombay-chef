"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Phone, Search, Trash2, Minus, Plus, Check, Printer, ChevronDown } from "lucide-react";

import type { OrderingMenu, OrderMenuItem, OrderModifier } from "@/lib/repositories/ordering-menu";
import type { CartLineInput } from "@/lib/ordering/types";
import type { Fulfilment } from "@/lib/ordering/constants";
import type { PriceResult } from "@/lib/ordering/pricing";
import { money } from "@/lib/format";
import { Button, Badge, Spinner } from "@/components/admin/primitives";
import { pricePhoneOrder, placePhoneOrder, lookupPhoneCustomer } from "@/app/admin/_actions/phone-orders";

/**
 * The order-taking screen, laid out like a till for a busy phone.
 *
 *   categories │ dishes, as a tap grid       │ the order
 *   (left)     │ (middle, most of the width) │ (right: who, how, what, pay)
 *
 * The person taking the call looks at one place for dishes and one place
 * for the order. The customer's details are a strip at the top of the order,
 * not a form of their own, so the dish grid gets the room. "/" jumps to
 * search from anywhere; Enter adds the first match; Esc clears.
 */

type Line = {
  /** Unique per line, so two of the same dish stay two separate lines. */
  id: string;
  /** Dish + options. Only decides whether a NEW tap merges into this line —
   *  never used to find a line to change. One field doing both jobs meant a
   *  note typed on one korma landed on every other korma too. */
  sig: string;
  item: OrderMenuItem;
  modifiers: OrderModifier[];
  qty: number;
  notes: string;
};

type Props = {
  location: { id: string; slug: string; name: string; deliveryEnabled: boolean; collectionEnabled: boolean };
  menu: OrderingMenu;
  takenBy: string;
};

const ALL = "__all__";

export function PhoneOrderForm({ location, menu, takenBy }: Props) {
  // ---- The caller ----------------------------------------------------------
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [known, setKnown] = useState<{ orders: number } | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [moreDetails, setMoreDetails] = useState(false);

  // ---- How they get it -----------------------------------------------------
  const [fulfilment, setFulfilment] = useState<Fulfilment>(location.deliveryEnabled ? "delivery" : "collection");
  const [line1, setLine1] = useState("");
  const [line2, setLine2] = useState("");
  const [city, setCity] = useState("London");
  const [postcode, setPostcode] = useState("");

  // ---- What they want ------------------------------------------------------
  const [lines, setLines] = useState<Line[]>([]);
  const [category, setCategory] = useState<string>(ALL);
  const [query, setQuery] = useState("");
  const [choosing, setChoosing] = useState<OrderMenuItem | null>(null);
  const [notes, setNotes] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  // ---- Money ---------------------------------------------------------------
  const [payment, setPayment] = useState<"cash" | "terminal">("cash");
  // The last server price and the inputs it was for. "Still pricing" is the
  // gap between the two, derived rather than stored.
  const [priced, setPriced] = useState<{ sig: string; result: PriceResult | null }>({ sig: "", result: null });

  // ---- Placing -------------------------------------------------------------
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [placed, setPlaced] = useState<{ code: string; dailySeq: number | null; totalPence: number } | null>(null);
  // One key per attempt: a double-click sends the same key twice and the
  // server returns the same order; a new order gets a new key.
  const attemptKey = useRef<string>(crypto.randomUUID());

  const items = useMemo(() => menu.categories.flatMap((c) => c.items), [menu]);

  // What the grid shows: a search across everything, else the chosen category.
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
    () => lines.map((l) => ({ itemId: l.item.id, modifierIds: l.modifiers.map((m) => m.id), modifierNames: l.modifiers.map((m) => m.name), qty: l.qty, notes: l.notes || undefined })),
    [lines],
  );

  // Server totals as the order changes. Debounced: a burst of "+ + +" is one
  // round trip, not three.
  const priceSig = JSON.stringify({ wire, fulfilment, postcode: fulfilment === "delivery" ? postcode : null });
  useEffect(() => {
    if (wire.length === 0) return;
    let cancelled = false;
    const t = setTimeout(() => {
      pricePhoneOrder({ locationId: location.id, locationSlug: location.slug, fulfilment, lines: wire, postcode: fulfilment === "delivery" ? postcode : null })
        .then((r) => { if (!cancelled) setPriced({ sig: priceSig, result: r }); })
        .catch(() => { if (!cancelled) setPriced({ sig: priceSig, result: null }); });
    }, 200);
    return () => { cancelled = true; clearTimeout(t); };
    // priceSig encodes every input used above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [priceSig]);
  const price = wire.length > 0 ? priced.result : null;
  const pricing = wire.length > 0 && priced.sig !== priceSig;

  // "/" from anywhere jumps to the dish search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "/" && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement)) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ---- Returning caller ----------------------------------------------------
  async function lookup() {
    const digits = phone.replace(/\D/g, "");
    if (digits.length < 7) return;
    setLookingUp(true);
    try {
      const found = await lookupPhoneCustomer(phone);
      if (found) {
        setKnown({ orders: found.orders });
        if (!name) setName(found.name);
        if (!email && found.email) setEmail(found.email);
        if (found.address && !line1) {
          setLine1(found.address.line1);
          setLine2(found.address.line2);
          setCity(found.address.city);
          setPostcode(found.address.postcode);
        }
      } else {
        setKnown(null);
      }
    } finally {
      setLookingUp(false);
    }
  }

  // ---- Adding dishes -------------------------------------------------------
  function add(item: OrderMenuItem, modifiers: OrderModifier[] = []) {
    const sig = item.id + "|" + modifiers.map((m) => m.id).join(",");
    setLines((prev) => {
      const i = prev.findIndex((l) => l.sig === sig && !l.notes);
      if (i >= 0) return prev.map((l, j) => (j === i ? { ...l, qty: l.qty + 1 } : l));
      return [...prev, { id: crypto.randomUUID(), sig, item, modifiers, qty: 1, notes: "" }];
    });
    setQuery("");
    setChoosing(null);
  }

  function pick(item: OrderMenuItem) {
    // A dish with a required choice (size, say) needs the choice made. One
    // with only optional extras goes straight in; extras are rare on the phone.
    const required = item.modifierGroups.filter((g) => g.minSelect > 0);
    if (required.length === 0) add(item);
    else setChoosing(item);
  }

  function setQty(id: string, qty: number) {
    setLines((prev) => (qty <= 0 ? prev.filter((l) => l.id !== id) : prev.map((l) => (l.id === id ? { ...l, qty } : l))));
  }

  // ---- Placing -------------------------------------------------------------
  function place() {
    setError(null);
    startTransition(async () => {
      const r = await placePhoneOrder({
        locationId: location.id,
        locationSlug: location.slug,
        fulfilment,
        lines: wire,
        contact: { name, phone, email: email || undefined },
        deliveryAddress: fulfilment === "delivery" ? { line1, line2, city, postcode } : undefined,
        notes,
        payment,
        idempotencyKey: attemptKey.current,
      });
      if (r.ok) {
        setPlaced(r);
      } else {
        setError(r.error);
        // No order is live after an error — either it was never created or
        // the server cancelled it. A fresh key lets "try again" try again.
        attemptKey.current = crypto.randomUUID();
      }
    });
  }

  function startAnother() {
    attemptKey.current = crypto.randomUUID();
    setPlaced(null); setError(null);
    setPhone(""); setName(""); setEmail(""); setKnown(null); setMoreDetails(false);
    setLine1(""); setLine2(""); setCity("London"); setPostcode("");
    setLines([]); setNotes(""); setPayment("cash"); setPriced({ sig: "", result: null });
    setCategory(ALL); setQuery("");
  }

  // ---- Placed ----------------------------------------------------------------
  if (placed) {
    return (
      <div className="mx-auto max-w-lg rounded-lg border border-sand bg-surface p-8 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[#e7f0e3] text-[#3a6b2e]"><Check className="h-6 w-6" /></div>
        {placed.dailySeq != null && <p className="font-display text-5xl text-text">Order {placed.dailySeq}</p>}
        <p className="mt-2 text-sm text-body">#{placed.code} · {money(placed.totalPence)} · {payment === "cash" ? "cash to collect" : "paid on terminal"}</p>
        <p className="mt-4 flex items-center justify-center gap-2 text-sm text-body"><Printer className="h-4 w-4" /> Printing on the {location.name} till now.</p>
        <Button className="mt-6" onClick={startAnother} autoFocus>Take another order</Button>
      </div>
    );
  }

  const itemCount = lines.reduce((s, l) => s + l.qty, 0);
  const missing: string[] = [];
  if (!name.trim()) missing.push("name");
  if (phone.replace(/\D/g, "").length < 7) missing.push("phone");
  if (fulfilment === "delivery" && (!line1.trim() || !postcode.trim())) missing.push("address");
  if (wire.length === 0) missing.push("dishes");
  const canPlace = !pending && missing.length === 0 && price?.ok;

  const field = "w-full rounded-md border border-sand bg-surface px-3 py-2 text-sm text-text placeholder:text-body/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass";

  return (
    <div className="grid gap-4 lg:grid-cols-[180px_minmax(0,1fr)_400px] lg:items-start">
      {/* ================= Categories ================= */}
      <nav className="flex gap-1 overflow-x-auto lg:sticky lg:top-20 lg:flex-col lg:overflow-visible" aria-label="Menu categories">
        <CategoryButton active={category === ALL && !query} onClick={() => { setCategory(ALL); setQuery(""); }}>All dishes <span className="text-body/60">{items.length}</span></CategoryButton>
        {menu.categories.map((c) => (
          <CategoryButton key={c.id} active={category === c.id && !query} onClick={() => { setCategory(c.id); setQuery(""); }}>
            {c.title} <span className="text-body/60">{c.items.length}</span>
          </CategoryButton>
        ))}
      </nav>

      {/* ================= Dishes ================= */}
      <section className="min-w-0">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-body/60" />
          <input ref={searchRef} className={`${field} py-2.5 pl-9 pr-16 text-base`} placeholder="Search any dish — chicken, pilau, naan…" autoComplete="off" value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && shown[0] && query.trim().length >= 2) { e.preventDefault(); pick(shown[0]); }
              if (e.key === "Escape") setQuery("");
            }} />
          <kbd className="pointer-events-none absolute right-3 top-2.5 rounded border border-sand bg-bg px-1.5 py-0.5 text-[11px] text-body/70">/ to search</kbd>
        </div>

        {choosing && (
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-brass/40 bg-brass/5 p-3">
            <span className="mr-1 text-sm font-medium">{choosing.name} —</span>
            {choosing.modifierGroups.filter((g) => g.minSelect > 0).flatMap((g) => g.options).map((o) => (
              <Button key={o.id} variant="secondary" className="py-2.5 text-base" onClick={() => add(choosing, [o])} autoFocus={o.isDefault}>
                {o.name}{o.priceDeltaPence > 0 && <span className="text-body">+{money(o.priceDeltaPence)}</span>}
              </Button>
            ))}
            <Button variant="ghost" onClick={() => setChoosing(null)}>Cancel</Button>
          </div>
        )}

        {shown.length === 0 ? (
          <p className="mt-6 text-sm text-body">Nothing matches “{query}”.</p>
        ) : (
          <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-4">
            {shown.map((m, i) => {
              const inOrder = lines.filter((l) => l.item.id === m.id).reduce((s, l) => s + l.qty, 0);
              const needsChoice = m.modifierGroups.some((g) => g.minSelect > 0);
              return (
                <button key={m.id} type="button" onClick={() => pick(m)}
                  className={`relative flex min-h-[76px] flex-col justify-between rounded-md border p-3 text-left transition-colors hover:border-brass hover:bg-brass/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass ${inOrder ? "border-primary/40 bg-primary/5" : "border-sand bg-surface"} ${query && i === 0 ? "ring-2 ring-brass/60" : ""}`}>
                  <span className="text-sm font-medium leading-snug">{m.name}</span>
                  <span className="mt-1 flex items-center justify-between text-xs text-body">
                    <span>{money(m.pricePence)}{needsChoice && " · size"}</span>
                    {inOrder > 0 && <span className="rounded-full bg-primary px-1.5 text-[11px] font-semibold text-on-dark">{inOrder}</span>}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* ================= The order ================= */}
      <aside className="rounded-lg border border-sand bg-surface lg:sticky lg:top-20">
        {/* Who */}
        <div className="border-b border-sand p-4">
          <div className="grid grid-cols-2 gap-2">
            <div className="relative">
              <Phone className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-body/60" />
              <input className={`${field} pl-9`} placeholder="Phone *" inputMode="tel" autoComplete="off" autoFocus value={phone}
                onChange={(e) => setPhone(e.target.value)} onBlur={lookup}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); lookup(); } }} />
              {lookingUp && <span className="absolute right-3 top-2.5"><Spinner /></span>}
            </div>
            <input className={field} placeholder="Name *" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          {known && <p className="mt-1.5 text-xs text-[#3a6b2e]">Ordered {known.orders} time{known.orders === 1 ? "" : "s"} before — details filled in.</p>}

          <div className="mt-3 inline-flex w-full rounded-md border border-sand p-0.5">
            {(["delivery", "collection"] as Fulfilment[]).map((f) => {
              const enabled = f === "delivery" ? location.deliveryEnabled : location.collectionEnabled;
              return (
                <button key={f} type="button" disabled={!enabled} onClick={() => setFulfilment(f)}
                  className={`flex-1 rounded px-3 py-1.5 text-sm font-medium capitalize transition-colors disabled:opacity-40 ${fulfilment === f ? "bg-primary text-on-dark" : "text-body hover:bg-sand/50"}`}>
                  {f}
                </button>
              );
            })}
          </div>

          {fulfilment === "delivery" && (
            <div className="mt-2 grid grid-cols-[1fr_110px] gap-2">
              <input className={field} placeholder="Address line 1 *" autoComplete="off" value={line1} onChange={(e) => setLine1(e.target.value)} />
              <input className={`${field} uppercase`} placeholder="Postcode *" autoComplete="off" value={postcode} onChange={(e) => setPostcode(e.target.value)} />
              <input className={field} placeholder="Flat, floor, building" autoComplete="off" value={line2} onChange={(e) => setLine2(e.target.value)} />
              <input className={field} placeholder="City" autoComplete="off" value={city} onChange={(e) => setCity(e.target.value)} />
            </div>
          )}
          {price && !price.ok && /deliver/i.test(price.error) && <p className="mt-1.5 text-xs text-primary">{price.error}</p>}

          <button type="button" onClick={() => setMoreDetails((v) => !v)} className="mt-2 flex items-center gap-1 text-xs text-body hover:text-text">
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${moreDetails ? "rotate-180" : ""}`} /> {moreDetails ? "Fewer details" : "Email, order note"}
          </button>
          {moreDetails && (
            <div className="mt-2 space-y-2">
              <input className={field} type="email" placeholder="Email (optional — they get a confirmation)" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
              <textarea className={`${field} min-h-14 resize-y`} placeholder="Note for the whole order — ring the top bell, leave at door…" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
          )}
        </div>

        {/* What */}
        <div className="max-h-[38vh] overflow-y-auto border-b border-sand">
          {lines.length === 0 ? (
            <p className="p-4 text-sm text-body">Tap dishes to add them. <span className="text-body/60">Press / to search.</span></p>
          ) : (
            <ul className="divide-y divide-sand">
              {lines.map((l) => (
                <li key={l.id} className="flex items-center gap-2 px-3 py-2">
                  <div className="inline-flex items-center rounded-md border border-sand">
                    <button type="button" aria-label="Fewer" onClick={() => setQty(l.id, l.qty - 1)} className="px-2 py-1.5 text-body hover:bg-sand/50"><Minus className="h-3.5 w-3.5" /></button>
                    <span className="w-6 text-center text-sm font-semibold">{l.qty}</span>
                    <button type="button" aria-label="More" onClick={() => setQty(l.id, l.qty + 1)} className="px-2 py-1.5 text-body hover:bg-sand/50"><Plus className="h-3.5 w-3.5" /></button>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{l.item.name}{l.modifiers.length > 0 && <span className="ml-1 font-normal text-body">· {l.modifiers.map((m) => m.name).join(", ")}</span>}</p>
                    <input className="w-full bg-transparent text-xs text-body placeholder:text-body/40 focus:outline-none" placeholder="note: no onions, extra hot…"
                      value={l.notes} onChange={(e) => setLines((prev) => prev.map((x) => (x.id === l.id ? { ...x, notes: e.target.value } : x)))} />
                  </div>
                  <span className="w-14 text-right text-sm">{money((l.item.pricePence + l.modifiers.reduce((s, m) => s + m.priceDeltaPence, 0)) * l.qty)}</span>
                  <button type="button" aria-label="Remove" onClick={() => setQty(l.id, 0)} className="p-1 text-body hover:text-primary"><Trash2 className="h-4 w-4" /></button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Pay */}
        <div className="p-4">
          <div className="grid grid-cols-2 gap-2">
            {([["cash", "Cash", fulfilment === "delivery" ? "at the door" : "at the counter"], ["terminal", "Card", "on the terminal"]] as const).map(([v, label, hint]) => (
              <button key={v} type="button" onClick={() => setPayment(v)}
                className={`rounded-md border px-3 py-2 text-left transition-colors ${payment === v ? "border-primary bg-primary/5" : "border-sand hover:bg-sand/40"}`}>
                <span className="block text-sm font-medium">{label}</span>
                <span className="block text-xs text-body">{hint}</span>
              </button>
            ))}
          </div>

          <dl className="mt-3 space-y-1 text-sm">
            <Row label={`${itemCount} item${itemCount === 1 ? "" : "s"}`} value={price?.ok ? money(price.subtotalPence) : "—"} />
            {price?.ok && fulfilment === "delivery" && <Row label="Delivery" value={price.deliveryFeePence === 0 ? "Free" : money(price.deliveryFeePence)} />}
            <div className="flex items-baseline justify-between border-t border-sand pt-2">
              <dt className="font-medium">Total</dt>
              <dd className="font-display text-2xl">{pricing ? <Spinner /> : price?.ok ? money(price.totalPence) : "—"}</dd>
            </div>
          </dl>
          {price && !price.ok && !/deliver/i.test(price.error) && <p className="mt-2 text-xs text-primary">{price.error}</p>}
          {price?.ok && <p className="mt-1 text-xs text-body">Ready in about {price.etaMin} min.</p>}

          {error && <p className="mt-3 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-sm text-primary">{error}</p>}

          <Button className="mt-3 w-full py-3 text-base" disabled={!canPlace} onClick={place}>
            {pending ? <><Spinner /> Placing…</> : `Place order${price?.ok ? " · " + money(price.totalPence) : ""}`}
          </Button>
          {!canPlace && !pending && missing.length > 0 && (
            <p className="mt-1.5 text-center text-xs text-body">Still needs: {missing.join(", ")}</p>
          )}
          <p className="mt-2 text-center text-xs text-body">Taken by {takenBy} <Badge tone="accent">phone</Badge></p>
        </div>
      </aside>
    </div>
  );
}

function CategoryButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick}
      className={`flex shrink-0 items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-sm transition-colors ${active ? "bg-primary text-on-dark" : "text-text hover:bg-sand/50"}`}>
      {children}
    </button>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <dt className="text-body">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
