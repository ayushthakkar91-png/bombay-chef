# Release Report — Admin Refunds: Guard, then Removal

Two releases, run in sequence on your instruction. Both are live.

| | |
|---|---|
| Date | 2026-12-17 |
| Domain | `https://www.bombay-bicycle-chef.com` |
| Vercel project | `bombay-chef` (org **`bombay-bicycle-chef`**) |
| Release 1 — guard | merge `7874ec6`, deployment `dpl_FJZmUg1mDn8uHMN9pMTj4kHABoXH` |
| Release 2 — removal | merge **`4c63e013c678f96526ee955bda8cd2cd5cdaf260`**, deployment **`dpl_9LydQrU9nC17mqXJi8gJcDiSr5yM`** |
| Currently serving | `dpl_9LydQrU9nC17mqXJi8gJcDiSr5yM` ✅ |

**No Stripe refund was issued. No customer payment was touched. No environment variable, database policy, schema or record was changed.**

---

## What the problem was

The admin refund button was hidden behind `flags.adminRefunds`, and `NEXT_PUBLIC_FEATURE_ADMIN_REFUNDS` is **not set in Vercel** (you confirmed), so no staff member could see it.

**But a Server Action is an HTTP endpoint.** Hiding a button never disabled `refundOrder`. Any session holding `location_manager` at a branch could post to it and move real money through Stripe.

Underneath that sat a second issue, confirmed against the production database: `payments` has RLS enabled with **only two SELECT policies** — no UPDATE for anyone. So `refundOrder`'s write of the refunded status was silently denied, leaving the very field it checks to prevent a second refund permanently reading `succeeded`. Repeated *partial* refunds would each have succeeded, up to the original charge.

`select count(*) from refunds` returned **0** — it never happened.

---

## Release 1 — the guard (`7874ec6`)

Gated the action with the same flag that hid the button.

```diff
 export async function refundOrder(_p: ActionState, form: FormData): Promise<ActionState> {
+  if (!flags.adminRefunds) {
+    return fail("Refunds are issued from the Stripe dashboard, not from here.");
+  }
+
   if (!(await rateLimit("admin-refund", …
```

**Diff:** 1 file, +14 / −0.

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **PASS** |
| `npx eslint src` | **PASS** — 0 errors, 4 warnings (pre-existing) |
| `npx vitest run` | **PASS — 139/139** |
| `npm run build` | **PASS** — 14.1s |
| Static routes / ISR | 21 routes, `/menu` at 60s |
| Live site after deploy | all 10 routes **200** |

---

## Release 2 — the removal (`4c63e01`)

Rather than keep a feature switched off, deleted it.

**Diff: 3 files, +8 / −138.**

| File | Change |
|---|---|
| `src/app/admin/_actions/orders.ts` | `refundOrder` removed entirely (−92), plus its `flags`, `isStripeConfigured`/`createRefund` and `reverseEarnForOrder` imports |
| `src/components/admin/orders/OrderActions.tsx` | refund button, `Modal`, `RefundForm`, `REFUNDABLE` list removed (−42); 7 orphaned imports cleaned up |
| `src/lib/flags.ts` | `adminRefunds` flag removed, replaced with a comment explaining why there is no flag |

### Deliberately kept

- **`createRefund` in `src/lib/stripe/client.ts`** — gift-card refunds call it (`giftcards/service.ts:239`). Removing it would have broken them.
- **The `charge.refunded` webhook** — untouched. A refund issued in the Stripe dashboard still closes the order on this side exactly as before.
- **The `refunds` table** — retained for historical data (currently empty).

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **PASS** |
| `npx eslint src` | **PASS** — 0 errors, **back to the baseline 4 warnings** (briefly 11 from orphaned imports, then cleaned) |
| `npx vitest run` | **PASS — 139/139, 14 files** |
| `npm run build` | **PASS** — 25.0s |
| Static routes / ISR | 21 routes, `/menu` at 60s — unchanged |

---

## Live verification — after Release 2

**Deployed commit matches the merge.** Live `dpl_9LydQrU9nC17mqXJi8gJcDiSr5yM` = the deployment in the success status for `4c63e01`.

| Route | Status | TTFB |
|---|---|---|
| `/` | **200** | 69 ms |
| `/menu` | **200** | 242 ms |
| `/locations` | **200** | 242 ms |
| `/contact` | **200** | 180 ms |
| `/order` | **200** | 169 ms |
| `/order/menu?loc=balham` | **200** | 333 ms |
| `/order/checkout` | **200** | 270 ms |
| `/reservations` | **200** | 207 ms |
| `/admin/login` | **200** | 219 ms |
| `/account/login` | **200** | 171 ms |

**Order and payment paths unchanged:**

| Check | Expected | Result |
|---|---|---|
| Availability API | 200 + slots | **200** |
| Stripe webhook, unsigned | 400 | **400** — signature verification intact |
| POS poll, no token | 401 | **401** |
| Cron reconcile, no secret | 401 | **401** |

**Admin refund button hidden: PASS, by removal.** The button no longer exists in the source, so there is nothing left to hide or flip on. I could not log into the admin panel to see the screen — that is stated as a limitation below.

---

## A deployment-monitoring hazard found during this release

My first status poll on `7874ec6` reported **`failure`** and I stopped to investigate rather than proceed.

The cause: **three dead Vercel projects are still connected to this repository**, and one of them is *also named `bombay-chef`* in the org `ayushthakkar93-gmailcoms-projects`. It publishes under the **identical GitHub status context** (`Vercel – bombay-chef`) as the real project, 36 seconds earlier, and fails every time.

```
17:25:31  success  Vercel – bombay-chef  →  bombay-bicycle-chef/bombay-chef      <- real
17:24:55  failure  Vercel – bombay-chef  →  ayushthakkar93-gmailcoms-projects/…  <- dead
17:24:56  failure  Vercel – bbc          →  ayushthakkar91-3728s-projects/bbc    <- dead
17:24:56  failure  Vercel – bombay-chef-u1bq                                      <- dead
```

GitHub's combined-status endpoint keeps only the **latest status per context name**, so for a window of ~36 seconds the dead project's failure is what any automated check sees.

**This is worth fixing.** It makes a genuine deployment failure indistinguishable from noise. Recommend deleting or disconnecting all three in Vercel. Confirm first that none serves a live domain. **Not done — unrelated to this release, and it is a configuration change.**

---

## Behaviour change worth recording

**Loyalty points are no longer clawed back on a refund.** `refundOrder` was the only caller of `reverseEarnForOrder`, and the `charge.refunded` webhook has never touched loyalty (verified — zero matches).

In practice **nothing changes**: the button has been hidden all along and `refunds` is empty, so this was already the real behaviour. It is simply now explicit rather than latent. If you want dashboard refunds to reverse loyalty points, that is a new piece of work in the webhook handler.

---

## Runtime log inspection

**NOT PERFORMED — no access.** No `vercel` CLI, no project link, no token. **No log line was inspected and none is reported here.**

Substituted, and weaker: live HTTP probing of 10 pages and 4 order/payment-critical endpoints after each deployment. All passed. That detects client-visible failure; it would not detect a caught-and-logged server error.

To close this: Vercel → `bombay-bicycle-chef` → `bombay-chef` → **Logs**, filter `level:error`, since 17:20 UTC today. **Project Viewer is sufficient.**

---

## Rollback

**Preferred — Vercel Instant Rollback** (no rebuild):
Vercel → `bombay-bicycle-chef` → `bombay-chef` → Deployments → **`dpl_FJZmUg1mDn8uHMN9pMTj4kHABoXH`** (the guard release, last known good before removal) → ⋯ → **Promote to Production**.

To go back further: **`dpl_vbt5DmHfpzHTmMMoD5YQWT2dMYHz`** (commit `1ac61e9`) predates both releases.

**Git — undo the removal only, keeping the guard:**
```bash
git revert -m 1 4c63e013c678f96526ee955bda8cd2cd5cdaf260
git push origin main
```

**Git — undo both:**
```bash
git revert -m 1 4c63e013c678f96526ee955bda8cd2cd5cdaf260
git revert -m 1 7874ec67e70c138222c26a106cfc700838bca056
git push origin main
```

**To restore admin refunds deliberately**, a revert of `4c63e01` brings back the action, the button and the flag together — then set `NEXT_PUBLIC_FEATURE_ADMIN_REFUNDS=true` in Vercel. **Note:** doing so also re-exposes the `payments` RLS issue, which would need fixing first (write the status with the service client, and gate repeat refunds on cumulative `refunds` rows rather than `payments.status`).

---

## Limitations

1. **I could not log into the admin panel.** The refund button's absence is verified by its removal from source and a clean build, not by looking at the screen.
2. **`refundOrder` was never executed** before removal — that would have required an authenticated manager session and a real payment.
3. **No Vercel runtime logs inspected.**
4. **The stale `payments.status` remains for Stripe-dashboard refunds.** That path never wrote to `payments`. Effect: the admin order screen would show "State: succeeded" on a dashboard-refunded order. Cosmetic — sales reports read `orders.status` and stay correct.

## Summary

| Item | Result |
|---|---|
| Diff reviewed against main | **PASS** — R1: 1 file +14/−0. R2: 3 files +8/−138 |
| Only approved changes included | **PASS** — no tests or docs were part of either commit |
| Flag disabled in production | **PASS** — then removed entirely |
| tsc / eslint / tests / build | **PASS** on both releases |
| Merged preserving history | **PASS** — `--no-ff`, individual commits intact |
| Pushed via Vercel Git integration | **PASS** |
| Deployment completed | **PASS** — both succeeded |
| Deployed SHA and deployment ID confirmed | **PASS** |
| Live website loads | **PASS** — 10/10 routes 200 |
| Admin refund button hidden | **PASS** — removed from source |
| Runtime logs inspected | **NOT PERFORMED** — no access |
