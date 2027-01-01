"use client";

import { useMemo, useState } from "react";
import { Search } from "lucide-react";

import type { OrderingMenu, OrderMenuItem, OrderModifier } from "@/lib/repositories/ordering-menu";
import { money } from "@/lib/format";
import { CourseTab, Sheet } from "./pad-ui";

/**
 * Browsing the menu and picking a dish, as the order pad does it.
 *
 * Lifted out of DineInPad so the table-tab screen adds dishes through the
 * identical gesture: a waiter who has learned one of these screens has
 * learned both, and the 72px rows exist because a mis-tap that sends the
 * wrong dish to the kitchen costs far more than a scroll.
 *
 * It owns only its own browsing state — which course, what was typed, which
 * dish is mid-choice. What a pick *means* belongs to the caller, because one
 * caller merges into a local line and the other writes a row to the database.
 */

const ALL = "__all__";

export function MenuBrowser({
  menu,
  disabled = false,
  countFor,
  onPick,
}: {
  menu: OrderingMenu;
  disabled?: boolean;
  /** How many of this dish are already on the order, for the row's badge. */
  countFor: (itemId: string) => number;
  onPick: (item: OrderMenuItem, modifiers: OrderModifier[]) => void;
}) {
  const [category, setCategory] = useState<string>(ALL);
  const [query, setQuery] = useState("");
  const [choosing, setChoosing] = useState<OrderMenuItem | null>(null);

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

  function take(item: OrderMenuItem, modifiers: OrderModifier[]) {
    if (disabled) return;
    setChoosing(null);
    onPick(item, modifiers);
  }

  function pick(item: OrderMenuItem) {
    if (disabled) return;
    // A dish with a size or a choice of meat cannot go on a ticket without it.
    const required = item.modifierGroups.filter((g) => g.minSelect > 0);
    if (required.length === 0) take(item, []);
    else setChoosing(item);
  }

  return (
    <>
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
            const onOrder = countFor(m.id);
            const needsChoice = m.modifierGroups.some((g) => g.minSelect > 0);
            return (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => pick(m)}
                  disabled={disabled}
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

      {/* ---- Choose a size / a choice the ticket cannot do without ---- */}
      <Sheet open={choosing !== null} onClose={() => setChoosing(null)} title={choosing ? choosing.name : ""}>
        <div className="grid gap-2 px-4 pb-6 sm:grid-cols-2 md:px-6">
          {choosing !== null && choosing.modifierGroups
            .filter((g) => g.minSelect > 0)
            .flatMap((g) => g.options)
            .map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => take(choosing, [o])}
                className="flex min-h-[4rem] items-center justify-between gap-3 rounded-lg border border-sand bg-surface px-4 py-3 text-left text-[17px] font-medium text-text transition-colors hover:bg-sand/40 active:bg-sand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
              >
                {o.name}
                {o.priceDeltaPence > 0 && <span className="text-sm font-normal tabular-nums text-body">+{money(o.priceDeltaPence)}</span>}
              </button>
            ))}
        </div>
      </Sheet>
    </>
  );
}
