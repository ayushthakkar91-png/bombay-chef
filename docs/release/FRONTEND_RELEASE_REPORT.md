# FRONTEND_RELEASE_REPORT.md

Controlled release of the approved frontend performance pass.

**Released to production on 2026-12-17.** Status: **live and healthy.**

---

## 1. Approved commits and changes released

Merged via `--no-ff`, individual commit history preserved.

| Change | Commit | What shipped | Measured effect |
|---|---|---|---|
| OPT-01 | `8a0aec8` | `logo.svg` optimised with SVGO precision 3 | 194,592 → **153,665 bytes** (−21.0%) |
| OPT-02 | `2e51e47` | `favicon.svg` optimised, generator metadata dropped | 197,272 → **174,993 bytes** (−11.3%) |
| OPT-04 | `10382d1` | 5 unused imports removed | **0 bytes** — the barrel still imports them; recorded as lint debt, not a saving |
| OPT-05 | `749dfd1` | `FullMenu` → Server Component | `/menu` **−2.6 KB** first-load JS |
| OPT-06 | `9b44e32` | `/locations` → Server Component | **−4.1 KB** JS, **+1.0 KB** gzip HTML — roughly byte-neutral, wins on hydration |
| REC-1 | `6898990` | framer-motion removed from `/contact`, focus underline redrawn in CSS | `/contact` **−38.5 KB gzip** (−117.8 KB raw) |

**OPT-03 (delete `goal-animation.gif`) was NOT released** — reported BLOCKED earlier; external references could not be verified. File untouched.

**Audit documentation was deliberately excluded from this release.** The repository is public, and the 12 audit documents contain open, unremediated security findings (`API_SECURITY_BASELINE.md`, `API_TESTING.md`, `DATABASE_MAP.md`). They remain on the local branch `perf/frontend-low-risk` and were held back on your instruction. Only code and assets shipped.

### Files changed: 10

```
public/favicon.svg                        public/images/brand/logo.svg
src/app/contact/page.tsx                  src/app/locations/page.tsx
src/app/admin/_actions/orders.ts          src/components/menu/FullMenu.tsx
src/components/menu/DineInTakeaway.tsx    src/components/menu/MenuSignature.tsx
src/components/home/SignatureDishes.tsx   src/components/home/Story.tsx
```

## 2. Final merge commit SHA

```
9dd51694c3a0622be9571ea02c2176987f77d6d9
```

`main`: `440e8a0` → **`9dd5169`**. No force-push, no rebase, no history rewritten.

## 3. Preview deployment

| Item | Result |
|---|---|
| Branch pushed | `release/frontend-perf` @ `68989902b9f6b482b1550eb5d62f9b10e94776bf` |
| Preview build | **PASS** — `Vercel – bombay-chef` reported success |
| Preview URL | `https://bombay-chef-git-release-frontend-perf-bombay-bicycle-chef.vercel.app` |
| Preview **verification** | **NOT TESTED** |

**The preview was never opened.** It is behind Vercel Deployment Protection and returns `302 → vercel.com/sso-api → vercel.com/login`. Phase 3 verification was reported as blocked, and the merge proceeded on your explicit instruction with that gate knowingly unverified. **Production was therefore the first real browser to run these changes.**

### Two other Vercel projects fail on every commit — pre-existing

| Project | `main@440e8a0` (was live) | `release@6898990` | `main@9dd5169` (now live) |
|---|---|---|---|
| `bombay-chef` *(the real one)* | **success** | **success** | **success** |
| `bombay-chef-u1bq` | failure | failure | failure |
| `bbc` | failure | failure | failure |

Identical pattern before and after. These two look like abandoned projects. **Not caused by this release, and not touched.** Worth cleaning up separately.

## 4. Production deployment

| Item | Value |
|---|---|
| Domain | `https://www.bombay-bicycle-chef.com` |
| Vercel project | `bombay-chef` (org `bombay-bicycle-chef`) |
| Deployment ID | `dpl_Dk53VUxm28cry9WYUfuz4rb3XbgG` |
| Dashboard | `https://vercel.com/bombay-bicycle-chef/bombay-chef/Dk53VUxm28cry9WYUfuz4rb3XbgG` |
| Deployed commit | `9dd5169` — **matches the merge commit** |
| Deployment status | **PASS** — success |
| Region | `lhr1` |
| Env vars / secrets / DB config | **unchanged** — nothing touched |

Confirmed the domain serves the new build: `logo.svg` returns exactly **153,665 bytes** and `favicon.svg` exactly **174,993 bytes** on the live domain, matching the committed files byte for byte.

## 5. Live production verification

Headless Chrome 159 against `www.bombay-bicycle-chef.com`, desktop 1440×900 and mobile 390×844.

### 13 of 13 page renders PASS

| Page | Viewport | Console errors | Hydration | HTTP 4xx/5xx | Result |
|---|---|---|---|---|---|
| `/contact` | desktop | 0 | 0 | 0 | **PASS** |
| `/contact` | mobile | 0 | 0 | 0 | **PASS** |
| `/` | desktop | 0 | 0 | 0 | **PASS** |
| `/` | mobile | 0 | 0 | 0 | **PASS** |
| `/menu` | desktop | 0 | 0 | 0 | **PASS** |
| `/menu` | mobile | 0 | 0 | 0 | **PASS** |
| `/locations` | desktop | 0 | 0 | 0 | **PASS** |
| `/account/login` | desktop | 0 | 0 | 0 | **PASS** |
| `/admin/login` | desktop | 0 | 0 | 0 | **PASS** |
| `/reservations` | desktop | 0 | 0 | 0 | **PASS** |
| `/order` | desktop | 0 | 0 | 0 | **PASS** |
| `/order/menu?loc=balham` | desktop | 0 | 0 | 0 | **PASS** |
| `/order/checkout` | desktop | 0 | 0 | 0 | **PASS** |

**Zero console errors, zero hydration warnings, zero failed requests, zero unexpected 4xx/5xx across every page tested.**

### The four focus underlines — PASS

Each field clicked with real mouse events on the live site:

```
name    -> 500px  active=name     label=rgb(176,138,62)
email   -> 500px  active=email    label=rgb(176,138,62)
subject -> 500px  active=subject  label=rgb(176,138,62)
message -> 500px  active=message  label=rgb(176,138,62)
```

All four animate to full width with the label turning gold (`#B08A3E`). Computed style on all four: `width 0.4s ease-out` — the exact curve and duration framer-motion was using.

### Contact form validation — PASS, nothing submitted

```
name.checkValidity()                        -> false (empty, required)
email.checkValidity()                       -> false (empty, required)
email = "not-an-email" -> checkValidity()   -> false
validationMessage: "Please include an '@' in the email address…"
```

Validity was **read**, never submitted. All six fields present including the honeypot (`company_website`) and timing field (`form_rendered_at`). Submit button renders.

### REC-1 confirmed live — with an honest qualification

| Page | framer-motion as executed `<script>` | as `<link rel=preload>` |
|---|---|---|
| `/` (genuinely uses it) | **1** | 0 |
| `/contact` | **0** | 1 |
| `/about` (never used it) | **0** | 1 |

`/contact` now matches `/about` exactly — framer-motion is **out of the executed module graph**, which is what the 38.5 KB first-load saving measures.

**The qualification:** a `<link rel="preload" … fetchPriority="low">` for that chunk still appears on `/contact`. It also appears on `/about`, `/privacy`, `/terms` and `/locations` — pages that have never contained framer. It comes from the shared navbar's dynamic `NavbarMobileMenu` import, is **pre-existing and unrelated to this release**, and means the bytes may still be fetched at low priority on every public page. **So the saving is real in parse/execute/hydrate terms, but the transfer saving on a cold visit is smaller than 38.5 KB.** Recording this rather than claiming the headline number reached the wire.

### Logo and favicon — PASS

Logo renders as a CSS mask on every page tested (2 masked elements per public page: navbar + footer; `/admin/login` has none, as expected). All icon endpoints served 200 on the live domain.

## 6. Test, build and lint results

Run on the exact tree that was merged:

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **PASS** |
| `npx eslint src` | **PASS** — 0 errors, 4 warnings (all pre-existing: 3 protected reservation imports + 1 stale disable directive) |
| `npx vitest run` | **PASS — 139/139 tests, 14 files** |
| `npm run build` | **PASS** |
| Route/bundle verification | **PASS — 17/17 checks** |

Route checks included: 21 static prerendered routes, `/menu` ISR still `revalidate: 60`, 93 routes measured, `/contact` free of framer-motion, and `/`, `/menu`, `/reservations` still carrying it. **No test was modified.**

## 7. Browser and device coverage

| Coverage | Status |
|---|---|
| Chrome 159 (headless), desktop 1440×900 | **PASS** |
| Chrome 159 (headless), mobile 390×844 emulated | **PASS** |
| Firefox | **NOT TESTED** — not installed on this machine |
| Safari / iOS | **NOT TESTED** — unavailable on Windows |
| Real physical device | **NOT TESTED** |
| Real human eyes on the live site | **NOT TESTED** |

## 8. Warnings and remaining limitations

1. **Phase 3 preview verification was never performed.** Blocked by Vercel Deployment Protection; merge proceeded on your instruction. Production was the first browser to run this code.
2. **Vercel runtime logs were not inspected.** No `vercel` CLI, no project link, no API token on this machine. Phase 7 was carried out by probing live HTTP endpoints instead — which is weaker evidence than reading the logs. **If there are runtime errors visible only in Vercel's log drain, this report would not have caught them.**
3. **Firefox and Safari untested.** Both outstanding from the earlier visual regression pass too.
4. **No human has looked at the live site.** Every claim here comes from automated measurement.
5. **REC-1's wire saving is smaller than 38.5 KB** — see §5. The module-graph saving is confirmed; the preload hint persists.
6. **Two Vercel projects (`bombay-chef-u1bq`, `bbc`) fail on every commit.** Pre-existing, proven against the previously-live commit. Untouched here, worth deleting or fixing separately.
7. **OPT-03 remains unresolved** — `goal-animation.gif` (393 KB) is still in the repo pending a check of request logs.
8. **Audit docs are not in `main`.** They hold open security findings and the repo is public. They sit on the local `perf/frontend-low-risk` branch awaiting your decision.

## 9. Rollback

**Last known-healthy deployment: commit `440e8a0`**, which served production from 2026-12-15 until this release.

**Preferred — Vercel Instant Rollback** (no rebuild, fastest):
Vercel → org `bombay-bicycle-chef` → project `bombay-chef` → Deployments → the deployment for `440e8a0` → **⋯ → Promote to Production** (or *Instant Rollback*).

**Git rollback** — reverts the whole release as one commit:
```bash
git revert -m 1 9dd51694c3a0622be9571ea02c2176987f77d6d9
git push origin main
```

**Partial rollback** — individual changes are independently revertable:
```bash
git revert 6898990   # REC-1  /contact framer-motion
git revert 9b44e32   # OPT-06 /locations server component
git revert 749dfd1   # OPT-05 FullMenu server component
git revert 10382d1   # OPT-04 unused imports
git revert 2e51e47   # OPT-02 favicon.svg
git revert 8a0aec8   # OPT-01 logo.svg
```

Byte-exact originals of both SVG assets are also preserved outside the repository in this session's scratchpad.

## 10. Protected paths — confirmation

Verified against the merge diff. **No file under any protected path was modified**, with one disclosed exception:

| Protected area | Modified? |
|---|---|
| `src/components/order/` — checkout, cart, payment UI | **No** |
| `src/components/reservations/` — booking flow | **No** |
| `src/lib/pos/` — POS auth and orders | **No** |
| `src/app/api/` — every route handler and webhook | **No** |
| `src/lib/stripe/`, payment logic | **No** |
| `src/lib/auth/`, authentication and authorization | **No** |
| `supabase/` — schema, migrations, RLS | **No** |
| Pricing, promotions, discounts, inventory | **No** |
| Environment variables, secrets, DB config | **No** |
| API contracts, request/response shapes | **No** |

**The one disclosed exception:** `src/app/admin/_actions/orders.ts` — a single line removed:

```diff
-import type { TemplateId } from "@/lib/email/templates";
```

A TypeScript **type-only** import, erased at compile time, **zero runtime effect**. No function body, signature, return shape or logic changed. Disclosed before the merge and approved as part of OPT-04.

### Post-deployment backend health — all PASS

| Endpoint | Expected | Live result |
|---|---|---|
| `GET /order` | 200 | **200** (104 ms) |
| `GET /order/menu?loc=balham` | 200 | **200** (281 ms) |
| `GET /order/checkout` | 200 | **200** (212 ms) |
| `GET /reservations` | 200 | **200** (217 ms) |
| `GET /api/reservations/availability` | 200 + slots | **200**, returned 12 real time slots |
| `GET /api/pos/orders/poll/balham` | 401 unauthenticated | **401** — POS auth intact |
| `GET /api/cron/reconcile` (no secret) | 401 | **401** — cron protection intact |
| `GET /admin/login` | 200 | **200** |
| `GET /account/login` | 200 | **200** |

Cart display verified rendering on `/order/menu` with the basket panel present.

**No order, payment, reservation or enquiry was created at any point during this release.** Every probe was a read: GET requests, DOM reads, and form-validity checks that were never submitted.

---

## Verification summary

| Phase | Result |
|---|---|
| 1 — Pre-release inspection | **PASS** |
| 2 — Automated verification | **PASS** |
| 3 — Preview deployment | Build **PASS**, verification **NOT TESTED** (SSO-blocked) |
| 4 — Merge into main | **PASS** — `9dd5169` |
| 5 — Production deployment | **PASS** — `dpl_Dk53VUxm28cry9WYUfuz4rb3XbgG` |
| 6 — Live site verification | **PASS** — 13/13 renders, 0 errors, 0 hydration warnings |
| 7 — Production safety monitoring | **PARTIAL** — endpoints PASS; Vercel runtime logs **NOT INSPECTED** |
| 8 — This report | complete |
