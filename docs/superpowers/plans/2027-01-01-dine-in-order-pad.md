# Dine-in Order Pad Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A waiter picks a table on a tablet, taps through the menu and sends the order to the kitchen, with no payment taken in the app.

**Architecture:** Dine-in is a new `orders.source` value, not a new fulfilment — `source: 'dine_in'`, `fulfilment: 'collection'`, plus a nullable `table_number`. The server action is a sibling of `placePhoneOrder` and reuses `priceCart` and `confirmPaidOrder`. The screen is a route in this Next.js app, pinned to the tablet home screen.

**Tech Stack:** Next.js 16 App Router, Server Actions, Supabase (service client), Tailwind v4, vitest.

**Spec:** `docs/superpowers/specs/2027-01-01-dine-in-order-pad-design.md`

## Global Constraints

- `fulfilment` is never given a third value. Dine-in is `fulfilment: 'collection'`.
- No file under `src/app/order/`, `src/app/api/`, `src/lib/stripe/`, `src/lib/pos/` or `src/lib/ordering/` changes behaviour for web orders.
- No payment is taken in the app. No Stripe call is added.
- Dine-in is excluded from the "should be in the till" figure in the close-of-day message.
- Every admin Server Action starts with a capability check; `action-coverage.test.ts` must stay green.
- Near-monochrome UI: existing sand/ink tokens, colour only for the send action and warnings.
- Migrations are additive and safe to run twice.

## Review Focus

1. **Two waiters send the same table at once** — both orders must be created, not silently deduplicated into one, because they are genuinely two rounds.
2. **A double-tap on Send** — must place one order, exactly as `placePhoneOrder`'s idempotency key does.
3. **Empty table number** — must be refused with a message, not written as a blank ticket the kitchen cannot match to a table.
4. **Online ordering paused, or outside ordering hours** — a dine-in order must still be placeable; those gates are for the website.
5. **A dine-in order on a day with no other orders** — the close-of-day message must still read correctly, with the till figure at zero rather than absent.

---

### Task 1: The database can hold a dine-in order

**Files:**
- Create: `supabase/migrations/0042_dine_in_orders.sql`

**Interfaces:**
- Produces: `orders.source` accepts `'dine_in'`; `orders.table_number text` nullable.

- [ ] **Step 1: Write the migration**

Drop and recreate `orders_source_check` with `('web','phone','walk_in','dine_in')`, exactly as 0036 wrote it. Add `table_number text` with `add column if not exists`. Index is not needed — dine-in is filtered by `source`, which the reports already scan. Header comment states why dine-in is a source and not a fulfilment, citing the spec.

- [ ] **Step 2: Verify it is additive**

Run: `grep -iE "drop (table|column)|delete from|update orders" supabase/migrations/0042_dine_in_orders.sql`
Expected: no matches. The only `drop` is the constraint being recreated.

- [ ] **Step 3: Commit**

```bash
git add supabase/migrations/0042_dine_in_orders.sql
git commit -m "feat(db): let an order be a dine-in order"
```

---

### Task 2: Validating a dine-in order

**Files:**
- Create: `src/lib/ordering/dine-in.ts`
- Test: `src/lib/ordering/dine-in.test.ts`

**Interfaces:**
- Produces: `export type DineInOrderInput = { locationId: string; locationSlug: string; tableNumber: string; lines: CartLineInput[]; notes?: string; idempotencyKey: string }`
- Produces: `export function validateDineInOrder(input: DineInOrderInput): string | null` — the message to show, or null when it is fine.

Pure, so the rules are tested without a database. The action in Task 3 calls it.

- [ ] **Step 1: Write the failing tests**

```ts
const base: DineInOrderInput = {
  locationId: "loc", locationSlug: "balham", tableNumber: "12",
  lines: [{ itemId: "i1", modifierIds: [], modifierNames: [], qty: 1 }],
  idempotencyKey: "0123456789abcdef0123456789abcdef",
};

it("accepts a table with something on it", () => {
  expect(validateDineInOrder(base)).toBeNull();
});

it("refuses a blank table number", () => {
  expect(validateDineInOrder({ ...base, tableNumber: "  " }))
    .toBe("Which table is this for?");
});

it("refuses an empty order", () => {
  expect(validateDineInOrder({ ...base, lines: [] }))
    .toBe("Nothing on the order yet.");
});

it("refuses a table number too long for a ticket", () => {
  expect(validateDineInOrder({ ...base, tableNumber: "x".repeat(17) }))
    .toBe("That table number is too long.");
});

it("lets the same table be sent twice, as two rounds", () => {
  // Two waiters, or a second round. The only thing that may collapse two
  // sends into one is the idempotency key, never the table number.
  const a = { ...base, idempotencyKey: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" };
  const b = { ...base, idempotencyKey: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" };
  expect(validateDineInOrder(a)).toBeNull();
  expect(validateDineInOrder(b)).toBeNull();
});

it("refuses a stale idempotency key", () => {
  expect(validateDineInOrder({ ...base, idempotencyKey: "short" }))
    .toBe("Please reload the page and try again.");
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/lib/ordering/dine-in.test.ts`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement `validateDineInOrder`**

Same key pattern as `placePhoneOrder`: `/^[0-9a-f-]{20,}$/i`. Table number trimmed, 1–16 characters.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run src/lib/ordering/dine-in.test.ts`
Expected: PASS, 6 tests.

- [ ] **Step 5: Commit**

```bash
git add src/lib/ordering/dine-in.ts src/lib/ordering/dine-in.test.ts
git commit -m "feat(ordering): the rules a dine-in order has to meet"
```

---

### Task 3: Placing a dine-in order

**Files:**
- Create: `src/app/admin/_actions/dine-in-orders.ts`
- Test: `src/lib/auth/action-coverage.test.ts` (must stay green, not edited)

**Interfaces:**
- Consumes: `validateDineInOrder`, `DineInOrderInput` (Task 2).
- Produces: `export async function placeDineInOrder(input: DineInOrderInput): Promise<{ ok: true; code: string; dailySeq: number | null; totalPence: number } | { ok: false; error: string }>`
- Produces: `export async function priceDineInOrder(input: { locationId: string; locationSlug: string; lines: CartLineInput[] }): Promise<PriceResult>`

- [ ] **Step 1: Implement both actions**

Model on `placePhoneOrder` ([phone-orders.ts:100](../../../src/app/admin/_actions/phone-orders.ts)). Differences, all deliberate:

- First statement of each: `await requireCapability("orders")`, then `requireRole("staff", input.locationId)`.
- `priceCart(locationId, "collection", lines, null, null, 0)` — collection, no fee, no promo, no customer.
- Insert with `source: "dine_in"`, `fulfilment: "collection"`, `table_number`, `payment_method: "cash"`, `status: "pending_payment"`, `delivery_address: null`, `contact_phone: null`, `contact_name: \`Table ${tableNumber}\``.
- No ordering-hours or pause check. The kitchen is open; those gates are the website's.
- Same idempotency-key lookup, then `confirmPaidOrder(orderId, { method: "cash", amountPence: total, paymentIntent: null })` so the ticket prints and the Telegram alert fires, exactly as a cash order does.
- `recordOrderEvent(orderId, "ORDER_CREATED", { source: "dine_in", tableNumber, takenBy })`.

`payment_method: "cash"` carries its existing meaning — placed, money not yet taken. Task 5 keeps it out of the till figure.

- [ ] **Step 2: Verify the guard is in place**

Run: `npx vitest run src/lib/auth/action-coverage.test.ts`
Expected: PASS. A new action without a capability check fails this.

- [ ] **Step 3: Verify no opening-hours gate crept in**

Run: `grep -nE "isOpenAt|getOrderingHours|closedMessage|getOrderingStatus" src/app/admin/_actions/dine-in-orders.ts`
Expected: no matches. A paused website or a closed ordering window must never
stop a waiter sending a table to the kitchen — those gates belong to the site.

- [ ] **Step 4: Verify nothing on the customer path moved**

Run: `npx vitest run && npx tsc --noEmit`
Expected: all tests pass, no type errors.

- [ ] **Step 5: Commit**

```bash
git add src/app/admin/_actions/dine-in-orders.ts
git commit -m "feat(orders): place a dine-in order from the floor"
```

---

### Task 4: The waiter's screen

**Files:**
- Create: `src/app/admin/(panel)/orders/dine-in/page.tsx`
- Create: `src/components/admin/orders/DineInPad.tsx`
- Modify: `src/lib/admin/enabled-sections.ts` — no change needed; `/admin/orders` already covers it. Confirm, do not edit if so.
- Modify: `src/components/admin/AdminShell.tsx` — add `{ href: "/admin/orders/dine-in", label: "Dine-in", icon: UtensilsCrossed, minRank: 1 }` beside the other order links.

**Interfaces:**
- Consumes: `placeDineInOrder`, `priceDineInOrder` (Task 3); `getOrderingMenu(slug)`; `PhoneOrderForm` as the reference implementation for cart state.

- [ ] **Step 1: Load the impeccable skill before writing any of this**

The spec's look-and-feel section is the brief: near-monochrome, large targets, type for hierarchy, no decorative colour, readable in a dim room.

- [ ] **Step 2: Build the page**

Server component: `requireCapability("orders")`, then `requireRole("staff")`, branch from `?loc=` exactly as `orders/new/page.tsx` does, `getOrderingMenu(location.slug)`, render `DineInPad`.

- [ ] **Step 3: Build `DineInPad`**

Client component. Three areas: table number, the menu, the running order. A fresh `crypto.randomUUID()` per attempt, replaced after any error so "try again" really retries. Send calls `placeDineInOrder`; on success it clears to a new empty order for the next table and shows the code and total.

- [ ] **Step 4: Verify it builds and renders**

Run: `npx tsc --noEmit && npx next build`
Expected: no errors; `/admin/orders/dine-in` appears in the route list.

- [ ] **Step 5: Commit**

```bash
git add "src/app/admin/(panel)/orders/dine-in" src/components/admin/orders/DineInPad.tsx src/components/admin/AdminShell.tsx
git commit -m "feat(orders): a dine-in order pad for the floor"
```

---

### Task 5: The close-of-day message tells the truth

**Files:**
- Modify: `src/lib/reports/daily-summary.ts`
- Modify: `src/lib/reports/daily-summary-message.ts`
- Test: `src/lib/reports/summary-message.test.ts`

**Interfaces:**
- Produces: `DailySummary` gains `dineInOrders: number` and `dineInPence: number`; `BranchDay` gains the same two.
- The existing `cashOrders` / `cashPence` stop counting dine-in.

- [ ] **Step 1: Write the failing tests**

```ts
it("keeps dine-in out of the till figure", () => {
  const s = summary({ cashPence: 4000, cashOrders: 2, dineInPence: 6000, dineInOrders: 3 });
  const text = renderDailySummary(s);
  expect(text).toContain("£40.00 should be in the till.");
  expect(text).not.toContain("£100.00 should be in the till.");
});

it("shows dine-in on its own line when there was any", () => {
  expect(renderDailySummary(summary({ dineInOrders: 3, dineInPence: 6000 })))
    .toContain("Dine-in: 3 · £60.00");
});

it("says nothing about dine-in on a day with none", () => {
  expect(renderDailySummary(summary({ dineInOrders: 0, dineInPence: 0 })))
    .not.toContain("Dine-in");
});

it("still reads correctly when dine-in was the only trade", () => {
  const text = renderDailySummary(summary({ orders: 3, totalPence: 6000, dineInOrders: 3, dineInPence: 6000 }));
  expect(text).toContain("Dine-in: 3 · £60.00");
  expect(text).toContain("£0.00 should be in the till.");
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `npx vitest run src/lib/reports/summary-message.test.ts`
Expected: FAIL on the new assertions; the existing tests still pass.

- [ ] **Step 3: Implement**

`getDailySummary` adds `source` to its select and counts a row with `source === 'dine_in'` into `dineInOrders`/`dineInPence` **instead of** cash. Dine-in stays inside `orders` and `totalPence` — it is trade. The renderer adds the line and leaves the till sentence reading `cashPence`.

- [ ] **Step 4: Run to verify they pass**

Run: `npx vitest run`
Expected: all pass, including the 17 existing summary tests unchanged.

- [ ] **Step 5: Commit**

```bash
git add src/lib/reports/daily-summary.ts src/lib/reports/daily-summary-message.ts src/lib/reports/summary-message.test.ts
git commit -m "fix(reports): keep dine-in out of the till figure"
```

---

### Task 6: Prove the website is untouched

**Files:** none changed.

- [ ] **Step 1: Confirm no customer-path file moved**

Run: `git diff --name-only main...HEAD | grep -E "src/app/order/|src/app/api/|src/lib/stripe/|src/lib/pos/|src/lib/ordering/(delivery|pricing|hours)"`
Expected: no output. `src/lib/ordering/dine-in.ts` is new and imported only by admin.

- [ ] **Step 2: Confirm fulfilment was never widened**

Run: `grep -rn "dine_in" supabase/migrations/ | grep fulfilment`
Expected: no output.

- [ ] **Step 3: Full verification**

Run: `npx tsc --noEmit && npx vitest run && npx eslint src && npx next build`
Expected: clean, all tests pass.

- [ ] **Step 4: Commit any fixes, then stop for live verification**

The migration must be run before the screen works. A web order placed after deploy must still price, pay and print — that check is the user's, on production.
