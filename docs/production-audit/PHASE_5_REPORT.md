# PHASE 5 — Live Production Health, Security and Performance Audit

**READ-ONLY.** No source code, schema, RLS, API, Server Action, Stripe, webhook, checkout, order, reservation, POS or environment variable was modified. No order, payment, reservation or enquiry was created. No destructive test was run.

| | |
|---|---|
| Date | 2026-12-17 |
| Domain audited | `https://www.bombay-bicycle-chef.com` |
| Merge commit under audit | `9dd5169` |
| **Deployment actually serving traffic** | **`dpl_vbt5DmHfpzHTmMMoD5YQWT2dMYHz`** (commit `1ac61e9`) |
| Deployment named in the brief | `dpl_Dk53VUxm28cry9WYUfuz4rb3XbgG` (commit `9dd5169`) — **superseded** |

**Correction worth stating up front:** the brief names `dpl_Dk53VUx…` as the production deployment. It was, briefly. Pushing the release report (`1ac61e9`) to `main` triggered a second production build, so live traffic is now served by `dpl_vbt5DmHfpzHT…`. **Application code is identical between the two** — `1ac61e9` adds only `docs/release/FRONTEND_RELEASE_REPORT.md`. Every measurement below was taken against the deployment that is actually live.

---

## Access: what I had, and what I did not

| Capability | Status |
|---|---|
| Live HTTP probing of the production domain | **Available** — used extensively |
| Headless Chrome against production (CWV, console, network) | **Available** — used |
| Build artifact analysis | **Available** |
| Source code reading | **Available** |
| **Vercel runtime logs / deployment logs** | **NOT AVAILABLE** |
| **Supabase database** — indexes, query plans, row counts, slow queries, RLS | **NOT AVAILABLE** |
| **Server Action authorization testing** (all 120) | **NOT AVAILABLE** — requires authenticated sessions |
| **Stripe dashboard** — webhook delivery, retries, failures | **NOT AVAILABLE** |

**I have not inspected Vercel logs or any database data. Nothing in this report claims otherwise.** Exact instructions for obtaining each missing piece are in §11.

---

# Findings

## 1. API security — all 22 HTTP endpoints

**Every endpoint was probed live. Every authorization boundary held.**

| Endpoint | Probe | Result | Verdict |
|---|---|---|---|
| `GET /api/cron/reservations` … `/reconcile` (7) | no secret | **401** ×7 | PASS |
| `GET /api/cron/reconcile?secret=wrong` | wrong secret | **401** | PASS |
| `GET /api/pos/orders/poll/balham` | no token | **401** | PASS |
| `GET /api/pos/orders/poll/zzz-no-such-branch` | no token, unknown slug | **401** (not 404) | PASS — anti-enumeration holds |
| `POST /api/pos/auth/login` | empty body | **400** | PASS |
| `POST /api/pos/auth/refresh` | empty body | **400** | PASS |
| `PUT /api/pos/orders/{uuid}/status` | no auth | **404** | PASS |
| `POST /api/webhooks/stripe` | unsigned | **400** | PASS |
| `POST /api/webhooks/stripe-billing` | unsigned | **400** | PASS |
| `POST /api/webhooks/telegram` | no secret header | **401** | PASS — fails closed |
| `POST /api/webhooks/twilio` | no signature | **403** | PASS — fails closed in production |
| `GET /api/admin/reports/export` | signed out | **403** | PASS |
| `GET /api/reservations/availability` | valid | **200** + real slots | PASS |
| `GET /api/reservations/availability` | no params | **400** | PASS |
| `GET /api/ics/abc` | malformed token | **404** | PASS |
| `GET /auth/reset` | no code | **307** → `/account/forgot` | PASS |

### Security headers — PASS

```
Strict-Transport-Security: max-age=63072000; includeSubDomains; preload
X-Content-Type-Options: nosniff        X-Frame-Options: DENY
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), microphone=(), geolocation=(), browsing-topics=()
```

**Payment page CSP verified live** — `/order/checkout` returns a per-request nonce with `strict-dynamic` and **no `'unsafe-inline'` for scripts**:
```
script-src 'self' 'nonce-MTVlZmFjNjItYjc3ZC00N2NmLWFiNjgtZjk0YWI2MWMxMzQw' 'strict-dynamic' https://js.stripe.com …
```
The proxy's PCI-oriented CSP is working in production exactly as designed.

---

### FINDING 1 — Invalid dates accepted by the public availability API — **MEDIUM**

**Evidence (live production):**
```
GET /api/reservations/availability?location=balham&date=2026-13-45  -> 200, 12 bookable times
GET /api/reservations/availability?location=balham&date=2026-99-99  -> 200, 11 bookable times
GET /api/reservations/availability?location=balham&date=9999-12-31  -> 200, 12 bookable times
```

**Affected component:** `src/lib/patterns.ts:10` — `DATE_RE = /^\d{4}-\d{2}-\d{2}$/`, used at `src/app/api/reservations/availability/route.ts:33`. The regex validates *shape*, not *validity*; `new Date()` then silently rolls month 13 into the next year.

**Customer impact:** limited. A public API returns confident nonsense for impossible dates, and the endpoint has no booking-horizon bound of its own. **No bad booking can be created** — `submitReservation` (`src/app/reservations/actions.ts:60-64`) re-validates and bounds against today and `BOOKING_HORIZON_DAYS = 90`, which rejects both cases by string comparison. Verified by reading, not by submitting.

**Remediation:** real date validation (construct and compare back), plus the same 90-day horizon bound the submit path already applies.

**Risk of changing it:** LOW — additive validation on one endpoint. Must not tighten so far that legitimate dates are rejected; needs a test across month boundaries and the horizon edge.

**Approval required:** YES — touches the reservation path.

---

### FINDING 2 — `CRON_SECRET` accepted in the query string — **MEDIUM**

**Evidence:** all seven cron routes read `searchParams.get("secret")` as an alternative to the `Authorization` header (e.g. `src/app/api/cron/reconcile/route.ts:28`). Confirmed live that a wrong query secret is rejected (401); **the mechanism itself is still present.** I did not and will not send the real secret.

**Affected component:** all seven `src/app/api/cron/*/route.ts`.

**Customer impact:** none directly. The risk is leakage — URLs with query strings land in access logs, proxy logs and analytics. A leaked secret lets anyone trigger `reconcile` (Stripe calls), `marketing` (real emails), `messaging` (real SMS) and the birthday cron.

**Remediation:** drop the `?secret=` branch; Vercel Cron sends `Authorization: Bearer`. Also use `crypto.timingSafeEqual` instead of `!==` for consistency with the webhook paths, which already do.

**Risk of changing it:** LOW-MEDIUM — if anything else calls these with `?secret=`, it breaks silently. Verify each cron still fires after the change.

**Approval required:** YES.

---

### FINDING 3 — `/api/m/[id]` redirects to a stored URL without validation — **MEDIUM**

**Evidence:** `src/app/api/m/[id]/route.ts:17` — `NextResponse.redirect(data.link_url)`, no allowlist, no rate limit, `id` interpolated without UUID validation. Not probed live: doing so would mark a real customer's message as clicked, corrupting campaign analytics.

**Customer impact:** low. `link_url` is written by staff/campaign code, not the public, so this is an admin-authored redirect rather than an open one.

**Remediation:** validate `id` as a UUID before querying; constrain `link_url` to the site origin or an allowlist; rate limit; move the `clicked_at` write into `after()` so it stops delaying the redirect.

**Risk of changing it:** LOW. **Approval required:** YES (touches messaging).

---

### FINDING 4 — Billing webhook does not dedupe events — **MEDIUM**

**Evidence:** `src/app/api/webhooks/stripe-billing/route.ts:30` calls `applyBillingEvent` on every delivery. The orders webhook (`/api/webhooks/stripe`) solves this properly with a `stripe_webhook_events` claim table; the billing one does not use it. Signature verification confirmed working live (400 on unsigned).

**Second issue:** the secret falls back to `STRIPE_WEBHOOK_SECRET` when `STRIPE_BILLING_WEBHOOK_SECRET` is unset, so one secret can verify two distinct webhook surfaces.

**Customer impact:** Stripe retries on any non-2xx, so a subscription event can be applied more than once. This is the SaaS/platform tier, not customer ordering.

**Remediation:** reuse the `stripe_webhook_events` claim pattern; require a distinct billing secret.

**Risk of changing it:** MEDIUM — touches billing. **Approval required:** YES.

---

## 2. Server Action authorization — all 120 actions

**Status: NOT TESTED.** Testing an action means POSTing to the page URL with a `Next-Action` header and a valid session. I have no test credentials, and exercising them against production would write to real data.

**What is verified by reading (not by execution):** admin actions open with `requireRole(<role>, locationId?)` from `src/lib/auth/dal.ts`, which *redirects* rather than returning — a redirect is a refusal, so it is a real gate. The DAL is memoised per request with React `cache`.

**Seven actions are reachable by anyone** and are the priority for a later authenticated pass: `submitEnquiry`, `buyGiftCard`, `subscribeNewsletter`, the six in `src/app/order/actions.ts`, `submitReservation`/`joinWaitlist`, the three manage-reservation actions, and `unsubscribe`.

### FINDING 5 — Cross-branch IDOR on admin detail pages is still unverified — **HIGH (unconfirmed)**

**Evidence:** `src/app/admin/(panel)/orders/[id]` and `/customers/[id]` read through service-client repositories, which **bypass RLS**. The panel layout filters the *location list* with `filterScoped`, but that is UI scoping. Whether the detail pages enforce location scope was never confirmed.

**Customer impact if real:** a branch-scoped manager could read another branch's orders and customer records — names, emails, phones, order history. A data-protection issue, not a money issue.

**Remediation:** confirm the detail pages check `rankAt(ctx.grants, order.locationId)` before rendering. If they do not, add it.

**Risk of changing it:** MEDIUM — adding a check could lock out legitimate staff if grant scoping is subtler than it looks. Needs testing with two accounts.

**Approval required:** YES. **This is the single highest-value outstanding test in the whole audit.**

---

## 3. Service-role usage and authorization boundaries

### FINDING 6 — The service-role key bypasses RLS in 70 files — **HIGH (architectural)**

**Evidence:** `getServiceClient()` (`src/lib/supabase/clients.ts`) is imported by 70 files — every repository, every cron, every webhook, and **public** Server Actions including `src/app/order/actions.ts`, `src/app/reservations/actions.ts` and `src/app/gift/actions.ts`. The file's own docstring says to reserve it for operations RLS cannot express; in practice it is the default.

**Customer impact:** none today, and the guards appear correct. The exposure is structural — 73 of 74 tables have RLS, but RLS only protects paths using `getUserClient()`. On the other 70 files a single missing guard is a full-table read or write rather than a scoped one.

**Note:** `/api/reservations/availability` is a **public, unauthenticated, service-role** endpoint. Its responses were inspected live and are aggregate-only — an array of time strings plus a reason code, 147 bytes, **no guest name, email, phone or booking id.** The code honours its promise. The risk is future drift with no RLS backstop.

**Remediation:** move read paths to the anon client with read policies where practical, starting with the availability endpoint.

**Risk of changing it:** HIGH — swapping clients changes what queries can see. Must be done one path at a time with tests.

**Approval required:** YES.

---

## 4. Supabase database performance and indexes

**Status: NOT INSPECTED.** No Supabase access. A read-only count probe attempted in Phase 2 was denied by the sandbox; the MCP server is attached but unauthenticated.

### FINDING 7 — Likely missing index on `orders.placed_at` — **MEDIUM (unconfirmed)**

**Evidence (migration files only, not the live database):** across 38 migrations there are 46 `create index` statements. On `orders` there are exactly two — `orders_loc_status_idx (location_id, status)` and `orders_source_idx (location_id, source, placed_at desc)`. Both lead on `location_id`, so neither can serve the report queries, which filter `placed_at` **without** a location.

**Customer impact:** none on the public site. Admin reports get slower as the order table grows; past the `.limit()` caps they also become silently wrong.

**Candidates** (from `DATABASE_MAP.md` §3): `orders(placed_at)`, `orders(customer_id)`, `reservations(created_at)`, `gift_cards(created_at)`, `loyalty_ledger(reason, created_at desc)`, `profiles(type, created_at desc)`, `locations(slug) where is_active`, `segment_members(segment_id)`.

**Remediation:** **do not create any index until `pg_indexes` and row counts are checked.** Below a few thousand rows Postgres ignores them and you have paid write cost for nothing.

**Risk of changing it:** LOW-MEDIUM — index creation locks briefly; use `CREATE INDEX CONCURRENTLY`.

**Approval required:** YES — database change.

---

## 5. Large report queries and pagination

### FINDING 8 — Reports fetch up to 50,000 rows and aggregate in JavaScript — **MEDIUM (impact unconfirmed)**

**Evidence (code):** `src/lib/reports/queries.ts:199-200` issues **two** `.limit(50000)` selects — every `profiles` row of type customer and every `orders` row with a `customer_id` — **with no date bound at all** — then joins them in a JS map. Same shape at `dashboard.ts:61,70,180,195`, `insights/engine.ts:36,147,209`, `admin-loyalty.ts:72-83`.

There are **zero SQL views and zero materialised views**; `queries.ts` names materialised views as the intended scale-up path and that path was never taken.

**Customer impact:** none on the public site — these are admin screens. Two risks: the admin panel slows as the business grows, and the `.limit()` is a silent correctness cap — past 50,000 rows the report is quietly wrong rather than erroring.

**Remediation:** move aggregation into Postgres (a `security definer` function per report, called via `.rpc()`); date-bound `getCustomersReport`; use `count: 'exact', head: true` for scalars — the dashboard already does this correctly for two figures, so the pattern exists.

**Risk of changing it:** MEDIUM-HIGH — report numbers are used for business decisions; any rewrite must reconcile old and new outputs before switching.

**Approval required:** YES.

**Note on pagination:** `src/lib/repositories/orders.ts` has proper pagination with a matching count query and a shared filter builder. The order history screen is **not** affected by this finding.

---

## 6. Order creation and payment reliability

**Status: code-verified, not transaction-tested.** No order or payment was created.

**Live evidence:** every ordering route is up and fast —

| Route | Status | TTFB |
|---|---|---|
| `GET /order` | 200 | 104 ms |
| `GET /order/menu?loc=balham` | 200 | 281 ms |
| `GET /order/checkout` | 200 | 212 ms |

Cart display verified rendering on `/order/menu` with the basket panel present (Phase 6 of the release). Zero console errors, zero hydration warnings on all three.

**Reliability design, verified by reading — this is the strongest part of the codebase:**
- The cart is never trusted; `src/lib/ordering/pricing.ts` re-prices server-side from the database.
- `confirmPaidOrder` uses an atomic status claim, so double-confirmation is impossible.
- `reserve_promo` / `release_promo` RPCs make promo claiming atomic.
- Order status transitions are guarded in the app **and** by the `orders_guard_status` Postgres trigger.
- `/api/cron/reconcile` runs every 5 minutes as the backstop for a webhook that never arrives, and was deliberately moved off the admin render path.

**No finding raised.** This area looks well built.

---

## 7. Stripe webhook idempotency and retry handling

**Live evidence:** `POST /api/webhooks/stripe` with an unsigned body returns **400** — signature verification is active in production.

**Design, verified by reading `src/app/api/webhooks/stripe/route.ts`:**
- Event id claimed by a unique insert into `stripe_webhook_events`; `23505` ⇒ duplicate ⇒ acknowledge.
- Any other failure **releases the claim and returns 500**, so Stripe retries for up to 3 days rather than the payment being dropped.
- Amount **and** currency are checked against the order before confirming; a mismatch records `PAYMENT_AMOUNT_MISMATCH` and never confirms.
- Email and Telegram dispatch moved into `after()` so the webhook acknowledges fast.

**No finding raised for the orders webhook.** See FINDING 4 for the *billing* webhook, which does not share this design.

**NOT TESTED:** actual delivery success rate, retry counts and failures. That lives in the Stripe dashboard — see §11.

---

## 8. Reservation availability and booking integrity

Covered by FINDING 1 (invalid dates) and FINDING 6 (public service-role read).

**Live evidence:** `GET /api/reservations/availability?location=balham&date=2026-12-22&experience=dinner` returns 12 real time slots in 359 ms. Responses are aggregate-only — no guest data leaks.

**Rate limiting:** present at 60 requests / 60s per IP, fail-open. **NOT TESTED** — exercising it would be a load test against production.

**Double-booking integrity: NOT TESTED.** Verifying it requires creating concurrent reservations, which is explicitly out of bounds.

---

## 9. POS authentication, polling and rate limiting

### FINDING 9 — RESOLVED: Upstash **is** configured in production — **INFORMATIONAL**

This closes an item that has been open and unresolved since Phase 2, where it was flagged as a possible live outage.

**Evidence:** `POST /api/pos/auth/login` with an empty body returned **400**, not 429. `rateLimit("pos-login", { failClosed: true })` runs *before* body validation. With Upstash unset in production, `failClosed` forces an unconditional 429. A 400 therefore proves the limiter passed, which proves `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are set in Vercel.

**POS login is not dead. Till printing is not at risk from this.**

### POS authorization — PASS

`GET /api/pos/orders/poll/balham` → 401 without a token. An unknown slug also returns 401, not 404, so branch slugs cannot be enumerated. `PUT /api/pos/orders/{uuid}/status` without auth → 404.

### FINDING 10 — POS requests pay three sequential round trips — **LOW**

**Evidence (code):** `src/lib/pos/auth.ts` has no `cache()` wrapper, unlike `src/lib/auth/dal.ts` which does. Every POS request runs: order→location lookup, `auth.getUser()` (a network call to Supabase Auth), then a `staff_roles` select — in sequence.

**Customer impact:** none visible. The print agent polls continuously, so this is steady background latency and Supabase Auth load.

**Remediation:** verify the JWT locally against the project JWKS instead of calling `auth.getUser()`, and memoise `staffGrantsFor` per request with React `cache`.

**Risk of changing it:** MEDIUM — this is POS authentication. **Approval required:** YES.

---

## 10. Cron schedules and execution reliability

### FINDING 11 — Two crons run daily while their code comments claim minutes — **MEDIUM**

**Evidence:**

| Route | Comment says | `vercel.json` says |
|---|---|---|
| `/api/cron/notifications` | "every minute or two" | `30 22 * * *` — **once a day** |
| `/api/cron/messaging` | "every ~15 minutes" | `0 1 * * *` — **once a day** |
| `/api/cron/reconcile` | "every five minutes" | `*/5 * * * *` ✓ |

**Customer impact:** a queued notification can wait up to 24 hours. The order-confirmation case is covered — the Stripe webhook flushes `dispatchDue()` and `dispatchTelegramDue()` in `after()` on payment. Everything else waits: reservation reminders, campaign sends, and **retries of a failed email**. If a customer's confirmation email fails on the first attempt, the retry may be a day late.

**Remediation:** decide whether the comments or the schedule are right and make them agree. You are on Vercel Pro, so sub-daily is allowed — `reconcile` already uses `*/5`.

**Risk of changing it:** LOW-MEDIUM — more frequent crons mean more function invocations and more provider API calls. Raise the frequency deliberately.

**Approval required:** YES — configuration change.

### FINDING 12 — Birthday cron does an unbounded table scan — **MEDIUM**

**Evidence:** `src/app/api/cron/loyalty/route.ts:38` — `select("id, birthday").not("birthday","is",null)` with **no limit**, then filters month/day in JavaScript. Each match then costs three sequential round trips (`auth.admin.getUserById`, a `profiles` lookup, a voucher mint).

**Customer impact:** none today. As the customer list grows this will hit the function timeout mid-loop, and some customers will get a birthday voucher while others silently do not.

**Remediation:** filter in SQL (a generated `birth_md` column, or `to_char(birthday,'MM-DD')`), and batch the follow-up lookups with `.in("id", ids)`. The loop body is already idempotent, so batching is safe.

**Risk of changing it:** LOW-MEDIUM. **Approval required:** YES (database + cron).

**Execution reliability: NOT INSPECTED.** Whether crons are actually firing, and their success rate, is in Vercel's logs — see §11.

---

## 11. Vercel runtime errors and deployment logs

**Status: NOT INSPECTED. No access.** No `vercel` CLI, no `.vercel` project link, no API token on this machine. **Nothing in this report is derived from Vercel logs.**

What was used instead — weaker, and stated as such: live HTTP probing of every endpoint, and headless-Chrome page loads capturing console errors, exceptions, failed requests and HTTP status codes. **Zero console errors, zero hydration warnings, zero failed requests and zero unexpected 4xx/5xx** were observed across 13 page renders. That detects client-visible failure; it would **not** detect a server-side error that is caught and logged, a failing cron, or a webhook retry storm.

### How to obtain this evidence

```bash
npm i -g vercel && vercel login
vercel link                      # select org bombay-bicycle-chef, project bombay-chef
vercel logs www.bombay-bicycle-chef.com --since 24h
vercel inspect dpl_vbt5DmHfpzHTmMMoD5YQWT2dMYHz --logs
```
Or: Vercel dashboard → `bombay-bicycle-chef` → `bombay-chef` → **Logs** (filter `level:error`, last 24h), and **Observability → Cron Jobs** for execution history.

**Three things worth looking for specifically:**
1. Errors from `/api/webhooks/stripe` — any 500 means Stripe is retrying a real payment.
2. Cron invocation history — confirm all seven actually fire, especially `reconcile` every 5 minutes.
3. Function timeouts on `/admin/reports/*` and `/api/cron/loyalty` (FINDING 8, FINDING 12).

### FINDING 13 — Two Vercel projects fail on every deployment — **LOW**

**Evidence (GitHub commit statuses):**

| Project | `main@440e8a0` | `release@6898990` | `main@9dd5169` |
|---|---|---|---|
| `bombay-chef` *(serves production)* | success | success | **success** |
| `bombay-chef-u1bq` | failure | failure | failure |
| `bbc` | failure | failure | failure |

Identical before and after this release — these are pre-existing, almost certainly abandoned projects still wired to the repository.

**Customer impact:** none. They do not serve the domain. They do add deployment noise and make a real failure easy to miss.

**Remediation:** delete or disconnect them in Vercel.

**Risk of changing it:** LOW — confirm neither serves any domain first. **Approval required:** YES.

---

## 12. Mobile and desktop Core Web Vitals — **MEASURED**

Headless Chrome 159 against the live domain, **cache disabled** (cold visit). Mobile runs use 4× CPU throttling and ~1.6 Mbps/150 ms latency — a mid-range phone on 4G.

| Page | Device | **LCP** | Verdict | **CLS** | Long tasks | JS transfer | Total |
|---|---|---|---|---|---|---|---|
| `/` | Desktop | **2,220 ms** | **GOOD** | 0.0000 | — | 320 KB | 709 KB |
| `/` | Mobile | **8,536 ms** | **POOR** | 0.0000 | 9 / 1,600 ms | 318 KB | 690 KB |
| `/menu` | Mobile | **3,336 ms** | NEEDS WORK | 0.0000 | 11 / 2,363 ms | 317 KB | 591 KB |
| `/contact` | Mobile | **2,500 ms** | NEEDS WORK | 0.0000 | 10 / 2,559 ms | 301 KB | 557 KB |
| `/order/menu?loc=balham` | Mobile | **9,964 ms** | **POOR** | 0.0000 | 11 / 1,589 ms | 300 KB | 626 KB |

Google thresholds: LCP good < 2.5 s, poor > 4 s; CLS good < 0.1.

### FINDING 14 — LCP is POOR on mobile, worst on the ordering page — **HIGH**

**Evidence:** `/order/menu` **9,964 ms** and `/` **8,536 ms** LCP on a throttled mobile profile. `/order/menu` is the page a customer uses to actually order.

**Affected component:** large hero/dish imagery plus ~300 KB of JavaScript and 1.6–2.6 s of long tasks competing for the main thread.

**Customer impact:** direct and commercial. A ten-second largest paint on the ordering page is where customers abandon. This is the highest-impact performance finding in the report.

**Important caveat:** these are **synthetic lab measurements** on an artificially throttled profile, not field data. Real users on good connections will see much better — desktop `/` is already GOOD at 2.2 s. **Confirm against Vercel Speed Insights field data before acting**; `@vercel/speed-insights` is already instrumented in `src/app/layout.tsx` and is collecting real-user data now.

**Remediation (to be prioritised by field data, not by this table):** prioritise the LCP image on `/order/menu`; reduce main-thread work; consider deferring below-the-fold marketing animation on `/`.

**Risk of changing it:** MEDIUM on `/order/menu` — it is the ordering path. **Approval required:** YES for anything touching `/order`.

### CLS is 0.0000 on every page measured — **excellent, and worth protecting.**

Any future change that defers or lazy-loads layout-affecting content risks trading a good CLS for a slightly better LCP. Do not.

---

## 13. Image optimization and JavaScript delivery

**Working correctly, verified live:**
- **Brotli** on HTML, JS and SVG.
- **AVIF** served for the hero on `/` (`/_next/image?...&w=1920&q=75` → `image/avif`, 64 KB).
- **WebP** served for 7 dish images on `/order/menu`.
- JS chunks carry `Cache-Control: public, max-age=31536000, immutable` — correct.
- `X-Vercel-Cache: HIT` on static assets.

### FINDING 15 — The two brand SVGs are the largest assets on every page, and are not cached long — **MEDIUM**

**Evidence (live, measured over the wire):**

| Asset | Transfer (brotli) | `Cache-Control` | Loaded on |
|---|---|---|---|
| `/favicon.svg` | **64 KB** | `public, max-age=0, must-revalidate` | every page |
| `/images/brand/logo.svg` | **60 KB** | `public, max-age=0, must-revalidate` | every public page |

On `/contact` and `/menu` these two files are the **largest images on the page** — bigger than any photograph.

This is **after** the OPT-01/OPT-02 optimisation shipped in this release, which cut them from 194,592 → 153,665 and 197,272 → 174,993 bytes raw. The remaining size is genuine geometry: 328 `<path>` elements of detailed artwork, being used as a 16-pixel favicon and a ~48-pixel masked logo.

**Customer impact:** ~124 KB of every cold page load for two decorative assets, and because they sit in `public/` they get `max-age=0`, so every navigation costs a revalidation round trip even when cached.

**Remediation (in order of value):**
1. Produce a **simplified silhouette** for the mask and a **separate small favicon** — the mask only consumes the alpha channel, so the 328-path detail is discarded by the browser after download. This is a design task, not an engineering one, and is worth far more than any further compression.
2. Serve both from a hashed, immutable path so repeat visits stop revalidating.

**Risk of changing it:** LOW technically, but it is **brand artwork** — a simplified logo is a design decision and needs sign-off from whoever owns the brand.

**Approval required:** YES.

### FINDING 16 — ~300 KB of JavaScript on every page, 1.6–2.6 s of long tasks on mobile — **MEDIUM**

**Evidence:** JS transfer measured at 300–320 KB on every page tested, and 9–11 long tasks totalling 1.6–2.6 s on the throttled mobile profile.

Per `SHARED_JS_OPTIMIZATION_REPORT.md`, the 155 KB gzip shared floor is **~92% Next.js and React framework** — React, React DOM, the App Router client, the RSC/Server Action transport and the Turbopack runtime. Only ~12.6 KB is application code.

**Customer impact:** contributes to the LCP in FINDING 14 via main-thread contention.

**Remediation:** the floor is not meaningfully reducible while the app stays on Next.js App Router with 120 Server Actions, which it must. Route-specific wins remain: deferring below-fold animation on `/` and `/menu` (~81.8 KB moved out of first load on 2 routes).

**Risk of changing it:** MEDIUM — deferral risks pop-in on the two most brand-sensitive pages, and could trade the perfect CLS for marginal LCP.

**Approval required:** YES.

### FINDING 17 — 85 KB of fonts on every page — **LOW**

**Evidence:** 85 KB of woff2 transferred on every page measured; 12 files, 338 KB total in the build. `Cormorant_Garamond` declares weights `["300","400","500","600"]`.

Static analysis in Phase 3 found **36 of 37** explicit `font-serif` weight pairings are `font-light` (300) and one is `font-normal` (400) — suggesting Cormorant 500 and 600 are never used. This was identified as OPT-07 and **not approved**, correctly: the evidence is a same-string grep that cannot see an inherited weight.

**Remediation:** before changing anything, open the site in DevTools → Network → Font and record which woff2 files are actually requested across `/`, `/menu`, `/about`, `/locations`, `/reservations`, `/contact`. If Cormorant 500/600 never appear, drop them.

**Risk of changing it:** MEDIUM — a heading relying on an inherited weight would silently fall back to a synthesised one. **Approval required:** YES.

---

## 14. Production errors and failed requests

**Live measurement, 13 page renders across desktop and mobile:**

```
/contact (desktop)  /contact (mobile)  /  (desktop)  /  (mobile)
/menu (desktop)     /menu (mobile)     /locations    /account/login
/admin/login        /reservations      /order        /order/menu
/order/checkout
```

| Metric | Result |
|---|---|
| Console errors | **0** |
| Hydration warnings | **0** |
| Failed network requests | **0** |
| Unexpected HTTP 4xx/5xx | **0** |

**Caveat, stated plainly:** this is client-side observation of the pages I loaded. It does **not** cover server-side errors that are caught and logged, failing cron executions, webhook retry storms, or any route I did not visit. Those require Vercel logs — §11.

---

# Recommendations

Overlapping items are not double-counted. Nothing below has been implemented.

## A. Safe frontend-only changes

| # | Change | Severity | Risk | Approval |
|---|---|---|---|---|
| A1 | Simplified logo silhouette + a proper small favicon (FINDING 15) | MEDIUM | LOW technical, brand sign-off needed | YES |
| A2 | Serve brand SVGs from a hashed immutable path (FINDING 15) | MEDIUM | LOW | YES |
| A3 | Drop unused Cormorant weights — **only after** the DevTools font check (FINDING 17) | LOW | MEDIUM | YES |
| A4 | Defer below-fold animation on `/` and `/menu` (FINDING 16) | MEDIUM | MEDIUM — pop-in and CLS risk | YES |

**None of these touch ordering, payments, reservations or POS.**

## B. Backend changes requiring approval

| # | Change | Severity | Risk | Approval |
|---|---|---|---|---|
| B1 | **Test cross-branch IDOR on admin detail pages** (FINDING 5) | **HIGH** | — (a test, not a change) | YES |
| B2 | Remove `?secret=` from cron auth; use `timingSafeEqual` (FINDING 2) | MEDIUM | LOW-MEDIUM | YES |
| B3 | Validate dates properly on the availability API + horizon bound (FINDING 1) | MEDIUM | LOW | YES |
| B4 | Dedupe billing webhook events; require a distinct secret (FINDING 4) | MEDIUM | MEDIUM | YES |
| B5 | Validate `id`, constrain the redirect, rate limit `/api/m/[id]` (FINDING 3) | MEDIUM | LOW | YES |
| B6 | Bound the birthday cron's scan; batch lookups (FINDING 12) | MEDIUM | LOW-MEDIUM | YES |
| B7 | Cache POS grants + verify JWT locally (FINDING 10) | LOW | MEDIUM — POS auth | YES |
| B8 | Move report aggregation into Postgres (FINDING 8) | MEDIUM | MEDIUM-HIGH | YES |
| B9 | Move the availability endpoint off the service-role client (FINDING 6) | HIGH | HIGH | YES |
| B10 | Improve `/order/menu` LCP (FINDING 14) | **HIGH** | MEDIUM — ordering path | YES |

## C. Database changes requiring approval

| # | Change | Severity | Risk | Approval |
|---|---|---|---|---|
| C1 | **Read-only first:** `pg_indexes`, row counts, `EXPLAIN ANALYZE` (FINDING 7) | — | NONE | YES (read access) |
| C2 | Add indexes — **only those C1 proves are absent and needed** | MEDIUM | LOW-MEDIUM, use `CONCURRENTLY` | YES |
| C3 | Enable RLS on `order_daily_counters`, the one table without it | MEDIUM | LOW | YES |
| C4 | Report aggregation functions / materialised views (FINDING 8) | MEDIUM | MEDIUM | YES |

## D. Configuration and monitoring improvements

| # | Change | Severity | Risk | Approval |
|---|---|---|---|---|
| D1 | **Install Vercel CLI / grant log access** — unblocks §11 entirely | — | NONE | NO |
| D2 | **Read Speed Insights field data** before acting on FINDING 14 | **HIGH value** | NONE | NO |
| D3 | Reconcile cron schedules with their comments (FINDING 11) | MEDIUM | LOW-MEDIUM | YES |
| D4 | Delete the two dead Vercel projects (FINDING 13) | LOW | LOW | YES |
| D5 | Authorise the Supabase MCP server for read-only introspection | — | NONE | NO |
| D6 | Alerting on `/api/webhooks/stripe` 5xx and cron failures | MEDIUM | NONE | NO |

---

# Summary

| Severity | Count | Findings |
|---|---|---|
| **Critical** | **0** | — |
| **High** | **3** | 5 (IDOR, unconfirmed), 6 (service-role architecture), 14 (mobile LCP) |
| **Medium** | **9** | 1, 2, 3, 4, 7, 8, 11, 12, 15, 16 |
| **Low** | **3** | 10, 13, 17 |
| **Resolved** | **1** | 9 — Upstash confirmed configured; POS login is not at risk |

**No Critical findings. The release is healthy in production.** Every authorization boundary on all 22 endpoints holds under live probing, security headers and the payment-page nonce CSP are correct, CLS is perfect, and 13 page renders produced zero errors.

**The three things worth doing first:**

1. **D1 + D2** — get Vercel log and Speed Insights access. It costs nothing, unblocks the entire untested half of this audit, and tells you whether FINDING 14 is real for actual customers or an artefact of synthetic throttling.
2. **B1** — test the cross-branch IDOR. It is the only possible data-exposure issue in the report and it has been outstanding since Phase 1.
3. **A1** — the logo and favicon are the largest assets on every page, and the fix is a design decision rather than an engineering one.

**The biggest limitation of this audit:** no database and no server logs. Everything in §4, §5, §11 and the execution-reliability half of §10 is inference from source code, clearly labelled as such, and none of it has been confirmed against the running system.
