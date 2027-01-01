# Dine-in table tabs — design

**Date:** 1 January 2027. Builds on the dine-in order pad (merged, `eb6cd35`).

## What it is

A floor map of the branch's tables. Tap a table, see everything it has
ordered all evening, add to it, send rounds to the kitchen, close it at the
end with a bill.

## Why

The pad as shipped forgets a table the moment it sends. A waiter cannot see
what table 6 has had, cannot add a dessert to it, and cannot correct a
mistake. The order also lives only in the tablet's memory, so a sleeping
tablet loses it.

## Goals

- See every table at a glance: free, or what is on it and what is still to go.
- A tab that survives: the tablet sleeping, a reload, a second waiter.
- Add, change and remove anything not yet sent.
- Send a round; the kitchen ticket prints as it does today.
- Close the table with a total.

## Non-goals

- No payment. Card machine or cash, as now.
- No split bills.
- No table moves or merges.
- No floor plan with real positions — a grid in the branch's own order.

## Anti-goals

- A waiter deleting a dish the kitchen is already cooking, silently.
- A tab that two waiters can edit into different states.
- Anything that changes the customer website.

## The decisions

**Tables come from the `tables` table** (0005, per location, named, ordered,
already edited in admin under Tables & hours). No new list, no free text.

**A tab lives in the database, not the tablet.** Every change is written as
it happens. Two waiters on one table see the same thing, and a dead tablet
loses nothing. This is the single biggest cost in the build and the reason
it is not an afternoon.

**Sent lines lock.** Unsent lines are free to change — nobody is cooking
them. Sending a round creates a real order through the existing dine-in
path, so the kitchen ticket, the daily number and the reports all work
exactly as they already do. Those lines are then stamped with the order
that carries them and can no longer be edited.

**Removing a sent dish tells the kitchen over Telegram, not the printer.**
The print agent prints *orders* it polls; a void is not an order, and
changing the C# agent is out of scope here. The kitchen chat already exists
and is immediate. The message names the table and the dish.

**Closing a table shows the bill; it does not print one.** Same reason —
the agent can only print orders. The total goes on screen for whoever takes
the money, and the card machine prints its own receipt as today. A printed
itemised bill is a follow-up that needs the print agent, which self-updates
from GitHub, so it is reachable later.

## Data

- `dine_in_tabs`: id, location_id, table_id, status (`open` | `closed`),
  opened_by, opened_at, closed_at, closed_by.
  One open tab per table per branch, enforced by a partial unique index.
- `dine_in_tab_items`: id, tab_id, item_id, name, unit_price_pence,
  modifier ids and names, qty, notes, sent_order_id (null until sent),
  voided_at, voided_by, added_by, added_at.

Prices are snapshotted on the line when added, as the order items already
are, so a menu price change mid-meal does not rewrite a table's bill.

## What the builder decides

- The grid's look, within the pad's existing design language.
- Whether a closed tab is reopenable, or closing is final.
- How a void reads on screen once it has happened.

## Verification

- The website is untouched: the same greps as the pad's Task 6.
- A round sent from a tab is indistinguishable, to the kitchen and to every
  report, from one sent by the pad today.
