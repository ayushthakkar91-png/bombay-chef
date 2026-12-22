# Per-branch delivery charges — design

**Date:** 2026-12-22
**Status:** awaiting approval
**Touches:** delivery pricing (protected path) + a database migration

---

## Intent and why

Each branch should set its own distance→price bands.

Today there is one `delivery_tiers` table shared by every branch. The admin
Locations page renders it under a heading that says, accurately,
**"DELIVERY CHARGES — ALL BRANCHES"**. Balham cannot charge differently from
Battersea, and the shared table also silently caps how far *every* branch
delivers — a branch set to a 5-mile radius still stops at the furthest shared
band.

The request, in the owner's words: *"i want separate per branch"*.

## Goals

- Every branch owns its own distance bands, edited in that branch's own section
  of the admin Locations page.
- Each branch's reach is governed by its own bands and its own radius — never by
  another branch's settings.
- **Day-one behaviour is identical.** The migration copies the current bands to
  every branch, so no customer sees a different price the moment it ships.
- The branch picker still chooses the nearest branch that can genuinely deliver,
  now judging each candidate against *its own* bands.

## Non-goals

- Changing the radius model, geocoding, or the outcode-zone fallback.
- Changing `free_delivery_over_pence`, `min_order_pence`, flat `delivery_fee_pence`,
  or the per-mile fallback. All stay per-branch as they already are.
- A shared/default band set. Approach A offered one; it was not chosen.
- Touching checkout, orders, payments, POS or reservations.

## Anti-goals — what would make this a failure even if it worked

- A branch silently delivering further, or charging less, than it did yesterday.
- A deploy where bands are missing for a branch, so it falls through to the
  per-mile fallback and quietly charges different prices.
- The admin showing bands that are not the ones actually used at checkout.

## Constraints

- **Live site taking real orders.** This is the delivery fee calculation.
- `delivery_tiers.max_miles` is currently `unique` **globally** — that constraint
  must become per-branch or every branch after the first fails to save.
- RLS: `delivery_tiers` has `managers write delivery_tiers` for all, and no public
  read; reads go through the service client.
- The migration is **not** applied automatically (repo convention: staging first).
  Code must behave correctly both before and after it runs.

## Approaches considered

| | Approach | Trade-off |
|---|---|---|
| A | Nullable `location_id`; rows without one are a shared default, a branch overrides | Nothing changes on deploy and branches opt in, but two layers to reason about — "why is Battersea £1.99?" means checking two places |
| **B** | **`location_id` required; migration copies current bands to every branch** | **Matches how the owner described it, what you see on a branch is what applies. A change you want everywhere means editing three branches — fine at three** |
| C | Leave pricing shared, only remove the hidden global distance cap | Tiny and safe, but does not deliver per-branch pricing, which is the actual request |

**Chosen: B**, by the owner.

## The design

### Database — new migration `0039_delivery_tiers_per_location.sql`

```sql
alter table delivery_tiers add column if not exists location_id uuid
  references locations(id) on delete cascade;

-- Copy the existing shared bands to every branch, so pricing is unchanged.
insert into delivery_tiers (location_id, max_miles, fee_pence)
select l.id, t.max_miles, t.fee_pence
  from locations l cross join delivery_tiers t
 where t.location_id is null
on conflict do nothing;

delete from delivery_tiers where location_id is null;

alter table delivery_tiers alter column location_id set not null;

-- max_miles was globally unique; it must now be unique per branch.
alter table delivery_tiers drop constraint if exists delivery_tiers_max_miles_key;
create unique index if not exists delivery_tiers_loc_miles_idx
  on delivery_tiers (location_id, max_miles);
create index if not exists delivery_tiers_loc_idx on delivery_tiers (location_id);
```

Idempotent and safe to run twice. **The `cross join` is the important line** — it
is what makes the change invisible to customers on day one.

> **Unverified: the constraint name.** `delivery_tiers_max_miles_key` is
> Postgres's default name for a `unique` on that column, but I have no database
> access and have not confirmed it. **Check before running:**
> ```sql
> select conname from pg_constraint
>  where conrelid = 'delivery_tiers'::regclass and contype = 'u';
> ```
> If it differs, the `drop constraint` silently does nothing (`if exists`), the
> old global unique survives, and **the second branch fails to save**. This is
> the one line that must be confirmed against the real database first.

RLS is **not** changed. The existing `managers write delivery_tiers` policy
(`role_at_least('restaurant_manager')`, no location) continues to govern writes —
see the Admin section for why that is deliberate.

### Reading — `src/lib/ordering/delivery-tiers.ts`

`listDeliveryTiers()` gains a required `locationId`. A second function loads many
branches in one query, because the branch picker needs several at once:

```ts
listDeliveryTiers(locationId: string): Promise<DeliveryTier[]>
listDeliveryTiersFor(locationIds: string[]): Promise<Map<string, DeliveryTier[]>>
```

`feeForMiles`, `maxDeliveryMiles` and `freeDeliveryApplies` are pure and
**unchanged** — their 12 existing tests keep passing untouched.

**Fallback:** a branch with no rows returns `[]`, and the existing rule already
handles that — callers fall back to the per-mile charge rather than refusing to
deliver. This is what keeps the site working between deploy and migration.

### Pricing — `src/lib/ordering/delivery.ts`

Two call sites.

**1. `nearestByDistance` (~line 114) — the branch picker.** Today it loads one
global band set and judges every candidate against it. It will load bands for all
candidate branches in one query and judge each against its own:

- `withinBands` becomes per-candidate (already is, but from that branch's bands).
- `pickNearestBranch`'s global `bandLimitMiles` parameter is **removed**; each
  candidate carries its own `bandLimitMiles`, and `limit(c)` becomes
  `Math.min(c.radiusMiles, c.bandLimitMiles ?? Infinity)`.
- Selection rules are otherwise untouched: nearest wins, cheaper fee breaks a tie.

**This changes `pickNearestBranch`'s signature, and 7 existing tests call it
with the old one** (`src/lib/ordering/delivery.test.ts`, lines 18–56). Those 7
must be updated: the band limit moves from the second argument into each
candidate fixture. **Every scenario and every assertion stays exactly as it is** —
same distances, same fees, same expected branch. The tests change because the
contract genuinely changed, not to make a failure go away. If any assertion needs
altering to pass, that is a signal the behaviour changed and the work should stop.

**2. `checkDelivery` (~line 234) — single branch quote.** Loads that branch's
bands. The existing `Math.min(radius, bandLimit)` is kept, now with the branch's
own band limit.

### Admin — `src/app/admin/(panel)/locations/page.tsx`, `DeliveryTiers.tsx`, `_actions/delivery-tiers.ts`

**There is already a per-branch loop to put this in.** `page.tsx:32-38` renders,
for each internally-ordering branch, a section headed "Online ordering —
{loc.name}" containing `<OrderingToggle>` and `<OrderingHours>`. The charges
table joins that loop:

```
Online ordering — Balham
  [pause switch]  [ordering hours]  [delivery charges]      <- new
Online ordering — Battersea
  [pause switch]  [ordering hours]  [delivery charges]      <- new
```

- The `<div>` at `page.tsx:39-42` holding "Delivery charges — all branches" is
  **deleted**.
- `LocationsManager` is **not touched**. It is a table plus an edit modal, not a
  set of cards — the per-branch loop above is the right home.
- `saveDeliveryTiers(locationId, tiers)` takes the branch.

**The single most dangerous line in this change** is in the save action:

```ts
// today — deletes EVERY branch's bands:
await supabase.from("delivery_tiers").delete().gte("max_miles", 0);
// must become:
await supabase.from("delivery_tiers").delete().eq("location_id", locationId);
```

Left as-is, saving Balham's charges wipes Battersea's. The hand-rolled restore
on insert failure (there is no transaction across two PostgREST calls) must also
re-insert with `location_id`.

**Who can edit — unchanged, deliberately.** The action calls
`requireRole("restaurant_manager")` with no location, and the RLS policy is
`role_at_least('restaurant_manager')`, also with no location. Both mean org-wide
restaurant managers only. **This design does not change either.** Letting a
branch-scoped manager edit their own branch's charges would need the RLS policy
widened to `role_at_least('restaurant_manager', location_id)`, which is a
separate decision and is **not** part of this work.

- The component's docstring and the on-screen note ("These bands apply to every
  branch") are rewritten to describe one branch.
- **Only branches that take orders through this app get an editor.** Balham and
  Battersea are `provider: "internal"`; **Kilburn is `"external"`** and routes to
  the old platform, so it is absent from `orderingLocs` and needs no bands. The
  migration still copies bands to it; they sit unused and harmless.

### Behaviour at the edges

| Case | Result |
|---|---|
| Migration not yet run | `location_id` column missing → read returns `[]` → per-mile fallback. **Deliveries continue.** |
| Branch has no bands | `[]` → per-mile fallback, same as today's "no tiers configured" |
| Branch radius smaller than its furthest band | radius wins, as now |
| Branch radius larger than its furthest band | **band wins — unchanged**, but now it is that branch's own band, not another branch's |
| Free delivery over £X | still overrides everything, untouched |
| **Zero active locations when the migration runs** | the `cross join` copies nothing, then the delete removes the shared rows — every branch would be left with none. Harmless here (three branches exist) but the migration should be run with that checked, and it is why the delete comes *after* the insert |

## What's left to the builder

- Exact placement of the table within each branch card.
- Whether to show a short "no charges set — using £1/mile" note on an empty branch.
  I would; it prevents a silent fallback.
- Test names and arrangement.

## Testing

- **132 of the 139 existing tests pass untouched.** `feeForMiles`,
  `maxDeliveryMiles` and `freeDeliveryApplies` keep their signatures, so all
  **12** `delivery-tiers.test.ts` tests are unaffected.
- **7 tests in `delivery.test.ts` are updated** to the new `pickNearestBranch`
  shape, assertions unchanged — see the note above.
- Final count must still be **139 passing**, not 132.
- New unit tests for `pickNearestBranch` with per-candidate band limits:
  two branches, different bands, verify the right one is chosen and the right fee
  returned.
- Full gate: `tsc`, `eslint`, `vitest`, `npm run build`.
- **Manual, before merge:** on each branch in the admin, confirm the bands shown
  match what was there before the migration; check a delivery quote for a known
  postcode against each branch and confirm the fee is unchanged.

## Rollout

1. Migration run on **staging first** (repo convention; it is not auto-applied).
2. Code deployed only after the migration is confirmed on production — the
   fallback makes the reverse order survivable, but it would quietly change prices
   to the per-mile rule, which is an anti-goal.
3. Owner checks each branch's bands in the admin before this reaches `main`.

**Rollback:** revert the code commit. The migration is additive; leaving
`location_id` in place is harmless to the reverted code, which ignores it — but
reverted code would then read every branch's rows at once. **So revert means
reverting the migration too**, or accepting that the old global read now sees
three branches' worth of bands. Safest rollback is Vercel instant-rollback to the
previous deployment, leaving the database alone until the code is back.

---

## Verification log

Every factual claim above was checked against the code and schema on
2026-12-22. Five claims in the first draft were wrong and have been corrected.

| # | Claim checked | Result |
|---|---|---|
| 1 | `delivery_tiers` has no `location_id`; `max_miles` globally `unique` | **Confirmed** — `0030:15` |
| 2 | Admin heading reads "Delivery charges — all branches" | **Confirmed** — `page.tsx:40` |
| 3 | Empty bands fall back to per-mile, not refusal | **Confirmed** — `delivery.ts:124-125, 242, 249` |
| 4 | Two tier call sites in the pricing path | **Confirmed** — `delivery.ts:114, 234` |
| 5 | Save action deletes with `.gte("max_miles", 0)` — i.e. **all branches** | **Confirmed** — this is the critical line |
| 6 | Save action uses the RLS-bound user client | **Confirmed** — so the RLS policy governs, not just `requireRole` |
| 7 | ~~139 tests pass untouched~~ | **WRONG** — 7 tests call `pickNearestBranch` with the old signature |
| 8 | ~~11 tests in `delivery-tiers.test.ts`~~ | **WRONG** — there are **12** |
| 9 | ~~Branch-scoped managers will edit their own charges~~ | **WRONG** — RLS and `requireRole` are both org-wide; not changed |
| 10 | ~~Table goes "inside each branch's card"~~ | **WRONG** — `LocationsManager` is a table + modal. The right home is the existing per-branch loop at `page.tsx:32-38` |
| 11 | ~~All three branches need an editor~~ | **WRONG** — Kilburn is `provider: "external"`; only Balham and Battersea are in `orderingLocs` |
| 12 | Constraint name `delivery_tiers_max_miles_key` | **UNVERIFIED** — no database access. Must be confirmed before running the migration |
| 13 | Three branches exist in seed data | **Confirmed** — balham, battersea, kilburn |
| 14 | `0030` seeds 1/2/3-mile bands | **Confirmed**, and it only seeds when the table is empty — the office's edited 1 mi / 1.5 mi bands are safe |

**Still unverified, and not verifiable from here:** the live row contents of
`delivery_tiers`, the real constraint name (#12), and whether migrations
`0031`–`0038` are all applied in production. All three need database access.
