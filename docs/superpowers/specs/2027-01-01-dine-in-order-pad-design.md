# Dine-in order pad — design

**Status:** awaiting approval. Nothing built.
**Date:** 1 January 2027

## What this is

An Android tablet in the waiter's hand. Pick a table, tap through the menu,
send to the kitchen. The ticket prints exactly as every other ticket does.

## Why

Dine-in orders are written on paper and carried to the kitchen. They are
invisible to the system, so they are absent from every report, the close-of-day
Telegram and the day's order count.

## Goals

- A waiter can take a table's order and send it to the kitchen.
- The kitchen ticket is the one the kitchen already knows.
- Dine-in orders are visible in admin alongside web and phone orders.

## Non-goals

- **No payment.** Settled on the existing card machine or in cash, as today.
- No split bills. Nothing to split when the app holds no money.
- No native Android build, no Play Store.
- No table booking, no floor plan.

## Anti-goals — what would make this a failure

- Anything that changes what a customer sees on the website.
- Anything that can stop online ordering, delivery pricing or Stripe working.
- A report whose revenue silently changes meaning.

## The decision that protects the live site

Dine-in is a **source**, not a fulfilment.

`orders.source` already allows `web | phone | walk_in` (0036) and takes a
fourth value with a one-column constraint change. `orders.fulfilment` is
`collection | delivery`, enforced in three tables (0006, 0032, 0040), and is
read by delivery pricing, the delivery-fee bands, ordering hours, date
overrides, driver tips and the POS mapping.

So:

- `source = 'dine_in'`
- `fulfilment = 'collection'` — the food is handed over on the premises. No
  delivery fee, no driver tip, no address. All of that falls out for free.
- new nullable `orders.table_number text`

A third fulfilment value would have touched every one of those paths. This
touches one constraint and adds one nullable column.

## Approaches considered

1. **New fulfilment `dine_in`.** Honest modelling, but it ripples into
   pricing, hours, overrides, tips, POS mapping and every report, on a system
   taking live orders. Rejected: the risk is all on the side that is working.
2. **Source `dine_in` + `fulfilment = 'collection'`** — chosen. Smallest
   blast radius. Cost: a report that groups by fulfilment counts dine-in with
   collection, so anything that needs them apart must group by `source`.
3. **A separate dine-in table.** Clean isolation, but then dine-in orders are
   not orders: no kitchen ticket, no admin screen, no daily number, nothing
   reused. Rejected.

## How an order is made

`placePhoneOrder` already does the whole job for a staff-created order whose
money is taken elsewhere: prices the cart, writes the order, records the
event, inserts the items, then `confirmPaidOrder` so the kitchen sees it and
the Telegram alert fires. Dine-in is its sibling and reuses it, with
`source: 'dine_in'`, a table number, and no address or phone.

## Payment and what the reports will say

The app holds no money, so the system cannot know whether a table paid by
cash or card — that happens at the till afterwards.

Therefore dine-in is recorded as `payment_method: 'cash'`, which already means
"placed, money not yet taken", and **the close-of-day message excludes dine-in
from the "should be in the till" figure** and shows it on its own line. Folding
it in would overstate the cash drawer by every card payment.

This is the one thing stage B (table tabs, settle as cash or card) would fix.

## The app

A web app on a route of its own, pinned to the tablet's home screen. Same
Next.js app, same staff login, same `requireCapability('orders')`. No second
codebase, no store release, updates when the site deploys.

## What the builder decides

- Screen layout and how the menu is browsed on a tablet.
- Whether table numbers are free text or a list per branch.
- Whether a second round adds to the same order or creates another.

## Verification before it goes near a branch

- Every existing test passes.
- No file under `order/`, `api/`, `stripe/`, `pos/` or `ordering/` changes
  behaviour for web orders.
- A web order placed after the change still prices, pays and prints.

## Look and feel

Minimal and quiet. This is a tool used a hundred times a shift in a dining
room, not a landing page.

- Near-monochrome: the site's existing sand/ink palette, no decorative colour.
  Colour carries meaning only — one accent for the send action, one for a
  warning. Nothing else is coloured.
- Large, plainly labelled targets. A waiter taps while standing, holding a
  tablet one-handed, often without looking for long.
- Type does the work: size and weight for hierarchy, not boxes and borders.
- Generous spacing over dense grids. A mis-tap that adds the wrong dish costs
  more than a scroll.
- No animation beyond what confirms a tap landed.
- Readable in a dim dining room and under a bright window: real contrast, no
  grey-on-grey.

Built with the `impeccable` skill's guidance rather than invented ad hoc.
