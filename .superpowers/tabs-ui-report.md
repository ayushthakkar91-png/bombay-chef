# Table tabs — UI build report

Branch `dine-in-table-tabs`, on top of the committed backend (`3221af8`).
Built under the `impeccable` skill (mode: Operate — in-world extension of the
order pad's existing design language; no new visual world).

## Files

New:

- `src/components/admin/orders/pad-ui.tsx` — `Sheet`, `StepButton`,
  `CourseTab`, `StrandedNotice`, `Attempt`. Lifted verbatim out of
  `DineInPad`.
- `src/components/admin/orders/MenuBrowser.tsx` — search, course tabs, 72px
  dish rows, required-modifier sheet. Lifted out of `DineInPad`.
- `src/components/admin/orders/TablePicker.tsx` — the shared grid of table
  squares, plus the no-tables empty state.
- `src/components/admin/orders/FloorMap.tsx` — `/admin/orders/tables`.
- `src/components/admin/orders/TableTab.tsx` — one table's tab.
- `src/app/admin/(panel)/orders/tables/page.tsx`
- `src/app/admin/(panel)/orders/tables/[tabId]/page.tsx`

Changed:

- `src/components/admin/orders/DineInPad.tsx` — now composes `MenuBrowser`
  and `pad-ui`; the typed table-number keypad is replaced by `TablePicker`.
  Net −255 lines.
- `src/app/admin/(panel)/orders/dine-in/page.tsx` — loads the branch's
  tables alongside the menu.
- `src/components/admin/AdminShell.tsx` — "Tables" nav entry beside Dine-in.

Untouched, as required: `src/app/order/`, `src/app/api/`, `src/lib/stripe/`,
`src/lib/pos/`, `src/lib/admin/enabled-sections.ts`.

## Design decisions

**Reuse before rebuild.** `DineInPad`'s menu browsing, sheet, stepper and
stranded-send notice were extracted rather than copied. Two screens drawing
the same bottom sheet from two copies is how a tablet ends up with two
slightly different hit targets for the same gesture. `MenuBrowser` owns only
its own browsing state; what a *pick* means belongs to the caller, because one
caller merges into a local line and the other writes a row to the database.

**The floor is a grid, not a plan.** Real positions would have to be drawn,
kept in step with a room rearranged for a party of twelve, and would still be
read as "table 6 is third along" — which the branch's own `sort_order` already
says. `grid-cols-2 sm:grid-cols-3 lg:grid-cols-4`, aspect 5:4: sixteen tables
land in four rows on a tablet with no scrolling, and six tables look right in
the same grid without it being hard-coded to either number.

**Three whole surfaces, not a stripe.** Free = plain surface + sand border.
Open = sand fill. Owing the kitchen = brass border and brass fill. The square
itself is the signal, readable across a dim room, rather than a 4px marker the
waiter has to find. Free tables are deliberately *not* greyed: most of the
floor is free early on, and a screen of disabled-looking squares reads as
broken.

**The split is the screen.** "With the kitchen" and "Not sent yet" are two
sections with different affordances, not one list with disabled buttons
scattered through it. A row that can be edited carries a stepper, a note field
and a bin; a row that cannot carries none of them, only Cancel. Sent lines are
grouped by round with the time each went.

**Colour carries meaning only.** Maroon marks the two irreversible acts —
Send to kitchen, and the Cancel confirm — and nothing else. Brass marks
warnings. Close table is ink (`bg-text`), matching the pad's "Next table",
because it takes no money and prints nothing.

**No payment control anywhere.** Closing shows a total and says "Settled at
the till. Nothing is charged here."

**Zones** only get headings when the branch actually uses more than one; a
single heading over the whole floor is a line of type that pushes the bottom
row off screen and says nothing.

**Optimistic, then reconciled.** Steppers and notes move instantly and write
after a 400ms debounce, so three taps cost one request. A server re-render
that lands mid-edit keeps any line still dirty, so the digit under the thumb
is never yanked back. Added dishes show provisionally with a spinner and are
replaced by the real row on the next server render — marked, not removed, so
the dish does not blink off the tab.

## Double-send

Mirrors `DineInPad` exactly, and for the same reasons:

- `sendGuard = useRef(false)` — a synchronous guard, because `useTransition`'s
  flag lands a tick after the click and a second tap inside that tick would
  start a second send.
- One `crypto.randomUUID()` per attempt, held in a ref.
- Server **answered** with a failure → mint a new key, so "try again" is a
  real retry rather than a replay of the answer just given.
- Request **threw** (outcome unknown) → freeze the key and record what it was
  sent with. A fresh key here is the duplicate ticket the key exists to
  prevent.
- A frozen key whose retry the server then refuses → `strandedStuck`: that
  answer is ambiguous in exactly the wrong way, so the screen stops and asks
  for a human.
- `sendSig` is the unsent line ids, quantities and notes **on screen**. If
  that set has moved on since the frozen attempt, sending is blocked: the
  frozen key would hand back the old order's number while these dishes never
  reach the kitchen.
- Send is also disabled while any debounced write is still outstanding
  (`saving`), so a round can never go with a stale quantity.

`StrandedNotice` is shared with the pad; only the "it is there" label differs
("reload this table" rather than "clear for the next table").

## Cancelling a sent dish

Two steps, never one. Tapping Cancel opens a sheet naming the dish, the
quantity, the money coming off, and the sentence that matters: "The kitchen
has this and may already be cooking it… It cannot be undone from here."
"Keep it" is the plain button; "Cancel it, tell the kitchen" is maroon.

If `voidTabItem` comes back with the "kitchen was NOT told" failure, the line
*is* off the bill and the kitchen *is* still cooking. That is not an error the
screen may clear. It renders as a 2px maroon banner pinned above everything
else on the tab, with a warning icon and 18px type, naming the dish and saying
"Go to the pass and tell them now." The only way to dismiss it is a maroon
button reading "I have told the kitchen" — a claim a person makes, not a
dialog they close.

It is discriminated from ordinary failures by the phrase `NOT told` in the
action's error string. That is string-sniffing and I would rather it were a
discriminated union; see Concerns.

## Refusals the server makes

- **Editing a line that just went to the kitchen.** The screen never offers
  the control, but the round can go while a tap is in flight, so the server's
  refusal ("That has already gone to the kitchen…") is shown verbatim in an
  alert banner and the page is refreshed so the row moves to the right group.
- **Closing with unsent lines.** The Close button is replaced by the reason in
  plain words — "N dishes have not gone to the kitchen, so this table cannot
  be closed yet. Send them, or bin them." — rather than a greyed button.
- **Two waiters opening one table.** `openTab` is already race-safe; the floor
  map adds a synchronous ref guard so three quick taps do not each start their
  own navigation.

## The owner's mid-build change

"remove table number keypad and put there" — the pad's typed keypad screen is
gone. `TablePicker` is the single implementation used by both screens, so the
pad and the map can never disagree about what a table is called. The pad keeps
its one-shot behaviour otherwise; only the way the table is chosen changed. It
now sends the chosen table's **name** as `tableNumber`, which is what the
server already prints as "Table {name}".

Production currently has six placeholder tables (T1–T6) per branch. The grid
is sized by rules, not by a count, so six and sixteen both look right. If a
branch has no active tables, both screens show a named empty state pointing at
Reservations → Tables & hours, with a button that goes there.

## Commands

```
npx tsc --noEmit      clean
npx vitest run        25 files, 234 tests passed
npx eslint src        0 errors (4 warnings, all pre-existing in
                      src/components/reservations/*, untouched here)
npx next build        compiled; /admin/orders/tables and
                      /admin/orders/tables/[tabId] both present
```

Two eslint errors were found and fixed during the build: an `<a>` that should
have been `next/link`, and a ref written during render in `TableTab` (the
dirty-set is now a ref with a separate count for rendering).

## Concerns

1. **The "kitchen was NOT told" case is matched on a substring.** The action
   returns `{ ok: false, error: string }` with no code, and the banner this
   drives is the most safety-critical thing on the screen. If anyone rewords
   that message the banner silently degrades to an ordinary brass error. A
   discriminated result (`{ ok: false, code: "kitchen-not-told" }`) would fix
   it, but that is a backend change and the backend was handed to me done.
2. **Nothing is visually verified in a browser.** The project's standing rule
   is that the owner runs the servers, and the brief forbade starting one, so
   every layout claim here rests on the tokens and the existing pad's proven
   classes rather than on a screenshot. The floor map at 16 tables on a real
   tablet is the thing I would most want to see before service.
3. **`npx next build` failed once out of four runs** with "Turbopack build
   failed with 20 errors" and no detail, then passed three times unchanged. I
   believe it was a Windows file lock on `.next` from back-to-back runs, not
   the code, but it is worth knowing it happened.
4. **No realtime.** Two waiters on one table see the same data only as far as
   each one's last refresh. The spec's promise is that the tab survives, which
   it does; it does not promise live sync, and polling was out of scope.
5. **Closing is final.** The spec left this to the builder. There is no
   reopen; the confirm sheet says so ("anything ordered after this starts a
   new tab"). If the owner wants a mis-close undone, that is a new action.
6. **Provisional adds are dropped on a failed write** with the dish named in
   the error. On a flaky connection a waiter could tap the same dish twice
   while the first is still travelling and get two — the same risk the paper
   pad has, and cheap to correct because the line is unsent and editable.
