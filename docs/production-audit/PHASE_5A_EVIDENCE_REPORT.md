# PHASE 5A — Production Evidence and IDOR Security Verification

**READ-ONLY.** No code, permission, environment variable, database record, RLS policy or production configuration was changed. Nothing was merged or deployed. No authentication was bypassed or attempted to be bypassed. No customer order was accessed.

| | |
|---|---|
| Date | 2026-12-17 |
| Live deployment | `dpl_vbt5DmHfpzHTmMMoD5YQWT2dMYHz` |
| Commit | `1ac61e9` |
| Vercel project | `bombay-chef` (org `bombay-bicycle-chef`) |

## Outcome in one line

**D1 and D2 are BLOCKED** — no Vercel access, and I will not work around it. **B1 is substantially answered by source tracing: the reported cross-branch IDOR on `/admin/orders/[id]` appears to be correctly prevented by three independent layers.** Runtime proof is still **NOT TESTED**. The trace surfaced **one new, unrelated HIGH finding** in `refundOrder` that is more serious than the IDOR concern was.

---

# TASK 1 — Vercel runtime logs (D1)

## Status: NOT INSPECTED — access unavailable

| Check | Status |
|---|---|
| `vercel` CLI installed | **No** |
| `.vercel` project link in repo | **No** |
| `VERCEL_TOKEN` / `VERCEL_ORG_ID` / `VERCEL_PROJECT_ID` in environment | **None** |

**I did not attempt to bypass authentication, and I am not asking you to paste a token into this chat.** Nothing in this report is derived from Vercel logs.

Every D1 sub-item is therefore **NOT TESTED**: runtime and function logs, Server Action errors, API 4xx/5xx rates, function timeouts, cron execution failures, and errors affecting orders, checkout, payments, reservations and POS.

## What is needed

**Dashboard route (no token shared with me):**

Vercel → `bombay-bicycle-chef` → `bombay-chef` →
- **Logs** — filter `level:error`, last 24 h
- **Observability → Cron Jobs** — execution history and failures
- **Deployments → `dpl_vbt5DmHfpzHT…` → Runtime Logs**

Export or screenshot and share; I will analyse without needing credentials.

**CLI route** — the least-privilege path is a token scoped to this one project with **Viewer** (read-only) role. Set it in your shell as `VERCEL_TOKEN`; do not put it in chat or commit it.

```bash
npm i -g vercel
vercel login
vercel link                       # org: bombay-bicycle-chef, project: bombay-chef
vercel logs www.bombay-bicycle-chef.com --since 24h
vercel inspect dpl_vbt5DmHfpzHTmMMoD5YQWT2dMYHz --logs
```

**Permissions required:** Project **Viewer** on `bombay-chef` is sufficient for logs, deployments and Speed Insights. **Member/Owner is not needed** and should not be granted for this.

## Reading the results — expected vs unexpected

When the logs are available, separate these:

**Expected, not incidents** — these are the system working:
- `401` on `/api/cron/*` — scanners hitting cron routes without the secret
- `401` on `/api/pos/orders/poll/*` — POS token expiry and re-auth cycles
- `400` on `/api/webhooks/stripe` — unsigned probes
- `403` on `/api/webhooks/twilio` — unsigned probes
- `307` on `/admin/*` and `/account/*` — the proxy's signed-out redirect

**Unexpected, investigate immediately:**
- **Any `5xx` on `/api/webhooks/stripe`** — means Stripe is retrying a real payment. Highest priority.
- Function timeouts on `/admin/reports/*` or `/api/cron/loyalty` — predicted in Phase 5 FINDINGS 8 and 12
- Missing `/api/cron/reconcile` executions — it should appear every 5 minutes
- Any error naming `confirmPaidOrder`, `reserve_promo` or `release_promo`
- Server Action errors on `/order` or `/reservations`

## Time window

The window used for **every live probe in this report** is **2026-12-17, approximately 01:40–02:10 UTC**, against deployment `dpl_vbt5DmHfpzHT…`. There is no log window, because there are no logs.

---

# TASK 2 — Speed Insights field data (D2)

## Status: NOT INSPECTED — access unavailable

Speed Insights is a Vercel dashboard product. The same access gap as D1 applies. **No LCP, INP or CLS field value is reported here, for any route, because I have not seen any.**

`@vercel/speed-insights` **is** instrumented (`src/app/layout.tsx`) and the script loads in production — confirmed by observing `va.vercel-scripts.com/v1/speed-insights/script.js` in the network trace. **Real-user data is being collected right now**; I simply cannot read it.

**Where to find it:** Vercel → `bombay-chef` → **Speed Insights**. Set the period to 28 days, then switch the device filter between Mobile and Desktop and read the per-route table for `/`, `/menu`, `/order/menu`, `/contact`.

**Record these when you look:**

| Field | Why it matters |
|---|---|
| **Sample size per route/device** | Below ~100 samples the percentiles are noise. Say so if it is low. |
| **Period** | 28 days is the usual default |
| **p75 LCP, INP, CLS** | p75 is the Core Web Vitals threshold basis |
| Mobile vs desktop split | Phase 5 lab numbers diverged sharply between them |

## Lab measurements awaiting field confirmation

From Phase 5, headless Chrome, **4× CPU throttle and ~1.6 Mbps / 150 ms** — a deliberately pessimistic mid-range-phone profile, cold cache:

| Page | Device | Lab LCP | Lab CLS |
|---|---|---|---|
| `/` | Desktop (unthrottled) | 2,220 ms | 0.0000 |
| `/` | Mobile (throttled) | **8,536 ms** | 0.0000 |
| `/menu` | Mobile (throttled) | 3,336 ms | 0.0000 |
| `/contact` | Mobile (throttled) | 2,500 ms | 0.0000 |
| `/order/menu` | Mobile (throttled) | **9,964 ms** | 0.0000 |

**INP was not measured in the lab** — it requires real interaction; the lab run recorded long tasks (1.6–2.6 s total on mobile) as a proxy only.

**No optimisation should be based on this table.** Synthetic throttling routinely overstates LCP by a wide margin, and the desktop figure being GOOD at 2.2 s suggests the mobile numbers are dominated by the artificial CPU throttle. The one thing worth noting either way: **CLS is 0.0000 across every page**, and that is worth protecting against any future lazy-loading change.

**Explicit instruction honoured: no optimisation is recommended in this report on the basis of lab data alone.**

---

# TASK 3 — Cross-branch IDOR investigation (B1)

## Source-code analysis

### Trace of `/admin/orders/[id]`

**File:** `src/app/admin/(panel)/orders/[id]/page.tsx`

```ts
const [{ id }, ctx] = await Promise.all([params, requireStaff()]);
const order = await getOrderAdmin(id);
if (!order) notFound();

const scope = scopedLocationIds(ctx);
if (scope && !scope.includes(order.locationId)) notFound();
```

Three independent layers protect this page.

#### Layer 1 — Proxy authentication gate · **VERIFIED LIVE**

`src/proxy.ts`, matcher `/admin/:path*`. Signed-out requests redirect to login.

```
GET /admin/orders/00000000-0000-0000-0000-000000000000
  -> 307 https://www.bombay-bicycle-chef.com/admin/login?next=%2Fadmin%2Forders%2F00000000-...

GET /admin/customers/00000000-0000-0000-0000-000000000000
  -> 307 .../admin/login?next=%2Fadmin%2Fcustomers%2F00000000-...
```

No data leak, no 500, no stack trace. The proxy is explicitly an *authentication* gate only — authorization lives below.

#### Layer 2 — Page-level branch check · **VERIFIED BY SOURCE**

`scopedLocationIds(ctx)` (`src/lib/auth/scope.ts`) returns `null` for an org-wide grant, otherwise the array of granted location ids. The page calls `notFound()` when the order's `locationId` is outside that array. The `scope &&` guard correctly skips the check only for org-wide staff.

#### Layer 3 — Row Level Security · **VERIFIED BY SOURCE, logic proven**

`getOrderAdmin` and `listOrderEvents` (`src/lib/repositories/orders.ts:282, :308`) both use **`getUserClient()`** — the cookie-bound, RLS-enforced client. Not the service client.

```sql
-- 0006_ordering_payments.sql:182
create policy "staff manage orders" on orders for all
  using (role_at_least('staff', location_id))
  with check (role_at_least('staff', location_id));
```

The policy passes the **order's own** `location_id`. Resolving the function chain:

```sql
-- 0002_auth_and_rbac.sql:71
current_role_rank(loc) :=
  select coalesce(max(role_rank(role)), 0) from staff_roles
  where profile_id = auth.uid()
    and (location_id is null or (loc is not null and location_id = loc));

role_at_least(min_role, loc) := current_role_rank(loc) >= role_rank(min_role);
```

**Case analysis — a Balham-scoped `location_manager` requesting a Battersea order:**

| Predicate | Evaluates to |
|---|---|
| `location_id is null` | **false** — their grant is scoped to Balham |
| `loc is not null and location_id = loc` | **false** — `BALHAM = BATTERSEA` is false |
| rows matched | **none** → `coalesce(max(...), 0)` = **0** |
| `role_at_least('staff', BATTERSEA)` | `0 >= 1` → **false** |
| RLS verdict | **DENY** |

**Org-wide grant** (`location_id IS NULL`): first predicate is true, row matches for any `loc`, access granted for all branches — correct by design.
**Same-branch access**: `location_id = loc` is true, access granted — correct.

**Conclusion: the database denies cross-branch order reads even if both application layers were removed.**

`order_items`, `payments` and `order_events` all inherit the same scoping through a join on the parent order's `location_id` (`0006:191`, `0006:199`, `0023:50`). None of them is scoped merely by `is_staff()`.

### `/admin/customers/[id]` — the second page named in the original concern

**File:** `src/app/admin/(panel)/customers/[id]/page.tsx:19` — `await requireRole("restaurant_manager")` with **no location argument**.

In `roleAtLeast(grants, min, locationId?)` (`src/lib/auth/roles.ts`), an omitted `locationId` makes the clause `g.locationId === null || (locationId != null && ...)` satisfiable **only by an org-wide grant**. A branch-scoped manager fails it outright.

So this page is restricted to **org-wide restaurant managers**, which is strictly tighter than branch scoping. It uses the service client (`getCustomerProfile`, `admin-customers.ts:69`), but the gate above it is tighter than any branch check would be — and customer records are group-wide data, not branch-owned, so branch scoping would not be meaningful. **No IDOR here.**

### Server Actions — do they enforce authorization independently of the UI?

This is test #4 and the part that genuinely needed scrutiny, because some of these use the **service client, which bypasses RLS**.

All four take `id` and `locationId` from the submitted form. **The submitted `locationId` is attacker-controlled**, so `requireRole("…", locationId)` alone proves only that the caller has rights *at the branch they named* — not that the order belongs to it.

| Action | Guard | Mutating client | Cross-branch outcome | Verdict |
|---|---|---|---|---|
| `setOrderStatus` | `requireRole("staff", locationId)` | **user client (RLS)** | RLS matches 0 rows; `error` is null, so the action returns `ok(...)` | **Blocked** — but reports success. See FINDING 2. |
| `retryOrderNotification` | `requireRole` **+ explicit re-check**: `if (order.location_id !== locationId) return fail(...)` | service client | Rejected before any write | **Blocked — correct pattern** |
| `refundOrder` | `requireRole("location_manager", locationId)`, **no location re-check** | user client for reads, service for `refunds`/`audit_log` | Payment read is RLS-scoped → returns null → `fail("No captured payment to refund")` **before** Stripe is called | **Blocked, but only indirectly.** See FINDING 3. |
| `deleteOrder` | `requireRole("restaurant_manager", locationId)` **+ `.eq("location_id", locationId)`** | user client (RLS) | Query binds both id and location | **Blocked — double-bound** |

`retryOrderNotification` is the model: it compares the order's **real** `location_id` against the submitted one. `refundOrder` does not, and is protected only by the RLS policy on `payments`.

### API routes handling orders

`/api/pos/orders/[id]/{status,printed,print-failed}` derive the location **from the order** via `locationOfOrder(id)` and then check `verifyPosRequest(request, locationId)` against that derived value. The direction is correct — the caller cannot assert which branch an order belongs to. Verified live: all return 401/404 without a valid token.

## B1 test results

| # | Test | Result | Evidence |
|---|---|---|---|
| 0 | Unauthenticated access to `/admin/orders/[id]` | **PASS** | 307 → `/admin/login?next=…`, live |
| 0b | Unauthenticated access to `/admin/customers/[id]` | **PASS** | 307 → `/admin/login?next=…`, live |
| 1 | User A can access their own branch's synthetic order | **NOT TESTED** | no test accounts, no synthetic orders |
| 2 | User B cannot access User A's synthetic order | **NOT TESTED** | — |
| 3 | Changing the order id does not bypass branch authorization | **NOT TESTED at runtime.** Source + SQL analysis says it cannot — three independent layers | §B1 analysis |
| 4 | Server Actions and APIs enforce authorization independently of the UI | **NOT TESTED at runtime.** Source analysis: all four actions blocked; POS API binds location to the order | table above |
| 5 | Direct requests cannot bypass page-level restrictions | **PARTIAL PASS** — proxy redirect verified live for unauthenticated requests. Authenticated cross-branch bypass **NOT TESTED** | — |

**Tests 1–4 are marked NOT TESTED, not PASS.** Performing them requires two dedicated staff accounts with different branch scopes and synthetic orders. No staging environment exists, no test accounts were provided, and creating synthetic orders in production would violate the standing restrictions. **Per your instruction, they are recorded as NOT TESTED rather than assumed to pass.**

### How to complete tests 1–4 safely

1. Create two dedicated test accounts — `test-balham@…` scoped to Balham, `test-battersea@…` scoped to Battersea — each with a **branch-scoped** `staff_roles` row (`location_id` set, **not** null; an org-wide grant legitimately sees everything and would invalidate the test).
2. Place two synthetic orders, one per branch, ideally with `payment_method = 'cash'` so no Stripe charge occurs.
3. Sign in as Balham; open Battersea's order id. **Expect 404 (`notFound`).**
4. While signed in as Balham, POST `setOrderStatus` directly with `id` = Battersea's order and `locationId` = Balham's id. **Expect: no change to the order.** Confirm the order's status is unchanged afterwards.
5. Repeat step 4 for `retryOrderNotification`, `refundOrder` and `deleteOrder`. **Expect explicit failure messages.**
6. Delete the synthetic orders and deactivate the test accounts.

**Step 4 is the important one** — it is the only test that exercises the attacker-controlled `locationId` path, and the one source analysis cannot fully settle.

---

# Findings

## FINDING 1 — Cross-branch IDOR on `/admin/orders/[id]`: NOT CONFIRMED — **severity reduced to LOW**

**Previous classification:** HIGH (unconfirmed), carried since Phase 1.

**Evidence:** three independent layers, each verified by source and one verified live. The RLS policy scopes by the order's own `location_id`, and `current_role_rank` provably returns 0 for a non-matching branch.

**Customer impact:** none identified.

**Remediation:** none required. **Complete the runtime tests above to close it properly** — the analysis is strong but it is not a test.

**Risk of changing anything:** n/a. **Approval required:** no change proposed.

---

## FINDING 2 — `setOrderStatus` reports success on a cross-branch no-op — **LOW**

**Evidence:** `src/app/admin/_actions/orders.ts:50`

```ts
const { error } = await supabase.from("orders").update({ status: next }).eq("id", id);
if (error) return fail(error.message);
```

The update runs through the RLS user client, so a cross-branch order matches zero rows. PostgREST returns success with no rows and **no error**, so the action falls through to `ok("Order accepted.")`. The query is not bound by `location_id`, unlike `deleteOrder` which uses `.eq("location_id", locationId)`.

**Customer impact:** none. Nothing is modified — this is a misleading confirmation message, not a breach. It would also mask a genuine attempt in the logs.

**Remediation:** add `.eq("location_id", locationId)` and `.select("id")`, then fail when no row comes back — matching the pattern `deleteOrder` already uses.

**Risk of changing it:** LOW-MEDIUM. It is the order status path used constantly during service; a mistake here stops the kitchen advancing orders. Needs testing at a real branch before shipping.

**Approval required:** **YES** — order workflow.

---

## FINDING 3 — `refundOrder` has no branch re-check and relies entirely on RLS — **MEDIUM (latent)**

**Evidence:** `src/app/admin/_actions/orders.ts:109-140`. After `requireRole("location_manager", locationId)` on the **submitted** location, the action reads the payment and then calls Stripe. **There is no check that the order actually belongs to `locationId`.**

A cross-branch attempt is blocked today only because the payment read goes through the RLS user client:

```sql
-- 0006_ordering_payments.sql:198
create policy "staff read payments" on payments for select
  using (exists (select 1 from orders o where o.id = order_id
                 and role_at_least('staff', o.location_id)));
```

The read returns null and the action exits at `fail("No captured payment to refund.")` — **before** `createRefund` is called. The protection is real, but it is incidental.

**Customer impact:** none today. The latent risk is structural: the codebase uses `getServiceClient()` in 70 files, and if this one read were ever switched to it for convenience, this action becomes a **cross-branch refund of real money** with no second line of defence.

**Remediation:** add the explicit check `retryOrderNotification` already uses — load the order, compare `order.location_id !== locationId`, fail. Three lines, no behaviour change for legitimate use.

**Risk of changing it:** LOW — additive guard on a path that already fails for these cases.

**Approval required:** **YES** — payment path.

---

## FINDING 4 — `payments` has no UPDATE policy, so `refundOrder` never records the refund on the payment row — **HIGH · CONFIRMED against the live database (2026-12-17)**

> **CONFIRMED.** `select policyname, cmd, roles from pg_policies where schemaname='public' and tablename='payments'` returned exactly two rows on production:
>
> | policyname | cmd | roles |
> |---|---|---|
> | `read own payments` | **SELECT** | `{public}` |
> | `staff read payments` | **SELECT** | `{public}` |
>
> No `UPDATE`, no `ALL`. The inference below is now fact: the payment-status write in `refundOrder` is silently denied by RLS.
>
> **One correction to my own analysis.** I originally wrote that financial reporting would drift. **That was wrong.** `getSalesReport` (`src/lib/reports/queries.ts:43-64`) derives `refundedCount` and `refundedPence` from **`orders.status`**, not `payments.status` — and `orders.status` *does* update correctly, because `orders` carries a `for all` staff policy. **Sales reporting is accurate.** The confirmed impact is narrower than I claimed and is restated below.
>
> **Scope, verified by tracing every `payments` write:** `confirm.ts:37` inserts the payment row with the **service client**, so payment creation on order confirmation is unaffected. `orders.ts:150` is the **only** write to `payments` that uses the RLS client, and it is the only one that fails.

**This was found while tracing B1 and is unrelated to the IDOR concern. It looks more serious than the issue I was asked to investigate.**

**Evidence.** Every policy on `payments` across all 38 migrations:

```
0006_ordering_payments.sql:162  alter table payments enable row level security;
0006_ordering_payments.sql:196  create policy "read own payments"  ... for select
0006_ordering_payments.sql:198  create policy "staff read payments" ... for select
```

**RLS is enabled and only `SELECT` policies exist. There is no `INSERT`, `UPDATE`, `DELETE` or `FOR ALL` policy on `payments` for any role.**

`refundOrder` writes the payment status through the **RLS-enforced user client**:

```ts
// orders.ts:150
await supabase.from("payments").update({ status: full ? "refunded" : "partially_refunded" }).eq("id", payment.id);
```

With no UPDATE policy, RLS denies it. PostgREST reports success with zero rows affected, and **the return value is not checked**.

Resulting state after a full refund:

| Step | Client | Outcome |
|---|---|---|
| Stripe refund | Stripe API | **succeeds** — money returned |
| `refunds` row insert | **service** (bypasses RLS) | **succeeds** |
| `orders.status = 'refunded'` | user client | **succeeds** — `orders` has a `for all` staff policy |
| `payments.status = 'refunded'` | user client | **silently denied** |

**Customer impact — restated after confirmation:**

1. **Repeated partial refunds are possible. This is the real issue.** The guard is `if (!payment || payment.status !== "succeeded") return fail(...)`. The status never changes, so the action can be run again on the same order.
   - A **full** second refund is stopped — by **Stripe**, not by this application. `createRefund` throws, the `catch` returns `fail("Stripe refund failed: …")`.
   - A **partial** refund can be repeated. Each call issues a fresh Stripe refund and inserts a new `refunds` row, until the cumulative total reaches the original charge. £5 refunded four times against a £20 order is four successful refunds totalling £20.
   - Worse, a partial refund leaves `full = false`, so `orders.status` is **not** set to `refunded`. The order continues to read as `paid` and nothing on the order screen indicates money has gone back.
   - **Bound on exposure:** Stripe caps cumulative refunds at the original charge, so no unbounded loss. `rateLimit("admin-refund", 10 per 300s)` also applies, and every call writes an `audit_log` row.
   - **Who can do this:** a `location_manager` or above at that branch. This is an insider-error or insider-abuse scenario, **not** something an anonymous attacker can reach. Financial-integrity severity **HIGH**; exploitability **MEDIUM**.

2. **The admin order screen shows a stale payment state.** `getOrderAdmin` reads `payments(status, …)` and the detail page renders it as "State". A fully refunded order shows **State: succeeded** next to a **Refunded** badge. Confusing during a dispute, but cosmetic.

3. **~~Financial reporting drifts~~ — WITHDRAWN.** See the correction above: sales reports read `orders.status`, which updates correctly.

**Has it actually happened?** Unknown — needs the second query below. The condition requires someone to have issued a *partial* refund and then repeated it.

**Confirming query already run** (2026-12-17) — result inline at the top of this finding:

```sql
select policyname, cmd, roles
from pg_policies
where schemaname = 'public' and tablename = 'payments';
```

Second check — whether this has bitten in production:

```sql
select o.code, o.status as order_status, p.status as payment_status
from orders o join payments p on p.order_id = o.id
where o.status = 'refunded'
order by o.created_at desc limit 20;
```

Any row with `order_status = 'refunded'` and `payment_status = 'succeeded'` is direct proof.

**Remediation (decide after confirming):** either perform the payment-status update with the service client — consistent with how `refunds` and `audit_log` are already written in the same function — or add a scoped UPDATE policy for managers. **The service-client route is smaller and avoids widening RLS.** Independently, check the result of that update and fail loudly rather than silently.

**Risk of changing it:** MEDIUM — it is the refund path, which touches real money. Needs a Stripe test-mode refund end to end before shipping.

**Approval required:** **YES** — payment logic, and possibly a database policy change.

---

# Access limitations

| Capability | Status | Consequence |
|---|---|---|
| Vercel runtime/function logs | **UNAVAILABLE** | All of D1 is NOT TESTED |
| Vercel Speed Insights | **UNAVAILABLE** | All of D2 is NOT TESTED; no field data reported |
| Supabase database (read-only) | **UNAVAILABLE** | FINDING 4 cannot be confirmed; RLS state inferred from migration files only |
| Staging environment | **DOES NOT EXIST** | B1 tests 1–4 cannot be run safely |
| Test staff accounts (two branches) | **NOT PROVIDED** | B1 tests 1–4 NOT TESTED |
| Stripe dashboard | **UNAVAILABLE** | Refund history for FINDING 4 not checked |

**I have not inspected any log line or database row. Every statement above is either a live HTTP observation, a source-code reading, or a logical derivation from SQL — and each is labelled as such.**

---

# Summary

| Finding | Severity | Confirmed? | Approval to fix |
|---|---|---|---|
| 1 — Cross-branch IDOR on `/admin/orders/[id]` | **LOW** (was HIGH) | Source: three layers hold. Runtime: **NOT TESTED** | No change proposed |
| 2 — `setOrderStatus` reports success on a no-op | **LOW** | Source-confirmed | **YES** |
| 3 — `refundOrder` relies on RLS, no explicit branch check | **MEDIUM** (latent) | Source-confirmed | **YES** |
| 4 — `payments` has no UPDATE policy; refund status never recorded | **HIGH** | **CONFIRMED** on production, 2026-12-17 | **YES** |

## What I would do next, in order

1. **Run the second query in FINDING 4** — whether any order is already in the mismatched state, and whether any order carries more than one `refunds` row. Read-only.
2. **Decide the fix for FINDING 4.** Two options, both needing approval:
   - **(a) Service client** — change `orders.ts:150` to write the payment status with `service` instead of `supabase`. The same function already writes `refunds` and `audit_log` that way, so it is consistent, one word, and widens nothing. **Recommended.**
   - **(b) Scoped UPDATE policy** on `payments` for managers. Correct in principle, but widens RLS on the payments table and is a database change.
   - Either way, **check the result of that update and fail loudly** rather than ignoring it, and consider gating repeat refunds on cumulative `refunds` rows rather than on `payments.status`.
3. **Grant Project Viewer on `bombay-chef`** — unblocks D1 and D2 together.
4. **Create the two test accounts and run B1 tests 1–4**, especially step 4, the direct Server Action POST with a mismatched `locationId`.

**The headline for this phase: the IDOR concern carried as HIGH since Phase 1 looks unfounded — three independent layers prevent it, and the SQL proves the database would refuse even if the application did not. But tracing it surfaced a refund-recording bug that matters more, and that one is now CONFIRMED on the production database.**

**Nothing has been implemented. No remediation will be attempted without your explicit approval.**
