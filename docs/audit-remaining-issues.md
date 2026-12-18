# Codebase Audit: Remaining Issues After Security & Hybrid Drizzle Fixes

**Date:** 2026-12-18
**Baseline Commit:** `1bd8b31` (branch `vicky`, synced `0 ahead, 0 behind` `origin/vicky` and `origin/main`)
**Database State:** `public._migrations` has `0001`–`0012` applied (`0011` at `2026-12-18T15:26:55.120Z`, `0012` at `2026-12-18T15:26:56.175Z`)
**Status:** Open (Baseline Audit)

---

## 1. Executive Summary & What Has Already Been Fixed

The two primary architectural/security issues—cross-tenant RPC tampering + non-atomic ledger writes (`0011` / `0012` in `b7410dc`) and the unused Drizzle ORM split (`e23b6ac`, `ADR-0002`)—are **resolved and verified**, alongside related baseline fixes across recent commits (`b7410dc`, `125b585`, `e23b6ac`, `1bd8b31`):

- **Security & Transactional RPCs (`0011`, `0012`, `b7410dc`):** Hardened `increment_account_balance` and added single-RTT `SECURITY DEFINER` RPCs (`create_transfer`, `pay_recurring_bill`, `update_transaction`) deriving `auth.uid()` internally with `SET search_path = ''`.
- **Hybrid Drizzle ORM (`e23b6ac`, `ADR-0002`):** Added transaction-local RLS wrapper `withAuthDb` (`src/lib/db/auth-db.ts`) over Supavisor `:6543` (`prepare: false`), migrated analytical reads (`getDashboardData`, `getMonthSummary`, `getMonthFinancialHealth`, `getBudgets`, `getBudgetDetail`), and wrapped multi-step mutations (`createTransaction`, `settleTransaction`, `deleteTransaction`, `adjustAccountBalance`) in single Drizzle transactions.
- **Auth Redirects, Timezone, SW & React 19 Hygiene (`b7410dc`):** Added `sanitizeRedirectPath` (`src/lib/auth/redirect.ts`), standardized `Asia/Jakarta` calendar helpers (`src/lib/utils.ts`), restricted `public/sw.js` (`voney-static-v2` + `CLEAR_USER_CACHES`) to static assets only, and resolved the 5 `react-hooks/set-state-in-effect` lint errors.
- **Governance & Repo Cleanup (`125b585`, `1bd8b31`):** Added `scripts/drift-check.ts` and removed unused `.serena/` configuration.
- **Production Build Check:** `npm run build` (Next.js 16.3.1 Turbopack) exited `0` locally.

**Remaining gaps** are concentrated in five areas: remote Vercel/RLS operational verification, CRUD Zod validation + error handling, `deleted_at` soft-delete consistency, client float math + offline/store test coverage, and the `26`-file god-file backlog.

---

## 2. Defect Scorecard

| Priority | Category | Count | Summary |
| :--- | :--- | :---: | :--- |
| **P0** | Critical / Data Loss / Cross-Tenant Leak | **0** | Initial `0008` RPC and split-ledger risks resolved by `0011`, `0012`, and `withAuthDb`. |
| **P1** | High — Validation, Soft Deletes, Test Gaps, Ops Gate | **4** | Unvalidated CRUD/profile actions & ignored errors; hard deletes & missing `deleted_at` filters; zero tests on `offline-sync.ts`/`use-app-store.ts` & skipped live 2-user `rls.test.ts`; remote Vercel `:6543` check. |
| **P2** | Medium — Precision, Hygiene, Tech Debt, Docs | **5** | Client optimistic float math; hardcoded login demo credentials; legacy schema fallback in `getTransactions` + online-only Capacitor `server.url`; 26 files `> 250 LOC`; stale `README.md`. |
| **P3** | Low — Edge Concurrency | **1** | `create_transfer` SQL pre-check `EXISTS` vs `unique_violation` guard on concurrent same-UUID calls. |

---

## 3. Operational & Deployment Checklist (Verify Remote Runtime)

> Not code defects, but required to prove production parity with `HEAD` (`1bd8b31`) and applied migrations (`0001`–`0012`).

1. **Vercel `DATABASE_URL` Pooler Port:** Confirm Vercel **Production & Preview** environment variables configure `DATABASE_URL` on Supavisor transaction pooler (`port 6543`, compatible with `prepare: false`), never `:5432`.
2. **Vercel Live Revision:** Confirm production Vercel deployment matches `HEAD` (`1bd8b31` / `e23b6ac`) so serverless actions match the applied `0011` and `0012` SQL functions.
3. **Live 2-User RLS Execution:** Run `src/lib/__tests__/rls.test.ts` against a non-production/staging Supabase instance with `SUPABASE_SERVICE_ROLE_KEY` set so the 3 currently env-skipped cross-tenant `withAuthDb` / RPC tests execute end-to-end.

---

## 4. Detailed Remaining Findings

### P1-1: Unvalidated Server Actions, Discarded Errors & Dead Revalidation Path

- **Evidence:**
  - `src/app/actions/categories.ts` (`1`–`152`): `createCategory`, `updateCategory`, `deleteCategory`, and `reorderCategories` perform no Zod validation (no `src/lib/validations/category.ts` exists); `reorderCategories` ignores per-row `{ error }` returns; `revalidatePath('/categories')` targets a non-existent route (`npm run build` confirms routes are `/accounts`, `/add`, etc.).
  - `src/app/actions/transactions.ts` (`399`–`444`): `createTransfer` parses and checks fields manually instead of validating via a Zod schema in `src/lib/validations/transaction.ts` (e.g., `transaction_date` format and account UUIDs are unchecked prior to calling the RPC).
  - `src/app/actions/accounts.ts`: `createAccount` validates `balance` manually (`50`–`57`) outside `createAccountSchema`; `reorderAccounts` (`137`–`152`) ignores per-update `{ error }`.
  - `src/app/actions/auth.ts` (`66`–`102`): `updateUserProfile` validates `displayName.trim()` manually without Zod bounds and awaits `supabase.auth.updateUser({ data: { display_name: trimmed } })` (`85`–`87`) without checking the returned `{ error }`.
- **Impact:** Malformed payloads bypass centralized validation contracts, failed reorder/auth-metadata updates silently claim success, and category updates revalidate a non-existent path.

### P1-2: Soft-Delete (`deleted_at`) Inconsistency & Swallowed Read Error

- **Evidence:**
  - `src/app/actions/accounts.ts` (`deleteAccount`, `118`–`130`), `src/app/actions/budgets.ts` (`deleteBudget`, `217`–`233`), and `src/app/actions/recurring.ts` (`deleteRecurringBill`, `174`–`189`) execute physical `.delete()` operations despite soft-delete `deleted_at` columns added in `0005_heavy_rocks.sql`.
  - `src/app/actions/recurring.ts` (`getRecurringBills`, `68`–`89`) omits `.is("deleted_at", null)` and swallows database query errors by returning `[]`.
  - `src/app/actions/budgets.ts` (`updateBudget`, `198`–`209`) omits `.is("deleted_at", null)`.
- **Impact:** Hard deletes permanently destroy ledger/history rows (`deleteAccount` deletes transactions directly) while other paths use soft-delete semantics; `getRecurringBills` silently masks DB outages as "no bills" and could surface soft-deleted rows if any exist.

### P1-3: Critical Test Gaps & Non-Standard Test Wrappers *(Mostly Resolved — `ADR-0003`)*

- **Status:** Offline-sync DI extraction + bug fixes (`offline-sync-storage.test.ts` `6` tests, `offline-sync-runner.test.ts` `6` tests), optimistic store reducer extraction + bug fixes (`app-store.test.ts` `6` tests), `node:test` migration (`auth-validation.test.ts` `17` cases, `financial-health.test.ts` `5` cases), and `SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS=1` gating + `npm run test:rls:anon` (`1` passed live) are **implemented and verified locally**.
- **Remaining:** Live 2-user cross-tenant `rls.test.ts` execution (`npm run test:rls` with `SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS=1`) still awaits a dedicated non-production/staging Supabase target with `SUPABASE_SERVICE_ROLE_KEY`.

### P2-1: Client Optimistic Balance & Summary Float Arithmetic

- **Evidence:** `src/lib/store/use-app-store.ts` (`131`–`180`, `295`–`345`) computes optimistic updates with raw JavaScript numbers (`currentSummary.income + tx.amount`, `currentBalance + tx.amount`, `Math.max(0, currentSummary.income - tx.amount)`).
- **Impact:** Can produce transient floating-point drift (e.g., `0.1 + 0.2`) in optimistic UI state compared to server-side integer-cents math (`toCents` / `fromCents` / `sumAmounts` in `src/lib/utils.ts`).

### P2-2: Hardcoded Demo Credentials, Legacy Column Fallback & Network-Coupled APK Shell

- **Evidence:**
  - `src/app/(auth)/login/page.tsx` (`27`–`33`, `200`–`250`): `handleFillDemo` and JSX embed `voney.demo@gmail.com` / `password123` directly in the client bundle.
  - `src/app/actions/transactions.ts` (`getTransactions`, `92`–`134`): retains legacy schema fallback logic for missing `is_settled` / `scope` columns despite `0006` and `0007` already being applied.
  - `capacitor.config.ts` (`9`–`12`): sets `server.url` to `https://voney-money-manager.vercel.app`, so cold-booting the Android wrapper requires live connectivity.
- **Impact:** Un-gated client credentials in bundle, unnecessary query complexity in `getTransactions`, and no offline cold-start fallback for native APK launches.

### P2-3: God-File Maintainability Backlog (`26` Files Exceed `250 LOC`)

Observed `wc -l` counts at `HEAD` (`1bd8b31`):

| Domain | Files (`LOC`) |
| :--- | :--- |
| **Main Pages & Modals** | `src/components/dashboard-client.tsx` (`1177`), `src/components/accounts-client.tsx` (`883`), `src/app/(main)/transactions/page.tsx` (`732`), `src/app/(main)/add/page.tsx` (`663`), `src/components/profile-client.tsx` (`660`), `src/components/category-manager-sheet.tsx` (`658`), `src/components/recurring-bills-client.tsx` (`599`), `src/components/financial-health-card.tsx` (`540`), `src/app/(main)/transactions/[id]/edit/page.tsx` (`537`), `src/components/budgets-client.tsx` (`511`), `src/components/category-grid.tsx` (`453`), `src/components/budget-detail-client.tsx` (`334`), `src/components/change-password-modal.tsx` (`325`), `src/app/(auth)/reset-password/page.tsx` (`300`), `src/components/speed-keypad.tsx` (`288`), `src/app/(auth)/login/page.tsx` (`283`), `src/components/transaction-detail-sheet.tsx` (`273`), `src/components/pwa-provider.tsx` (`267`), `src/components/balance-adjustment-modal.tsx` (`257`) |
| **Core Actions, State & Utils** | `src/lib/offline-sync.ts` (`508`), `src/lib/store/use-app-store.ts` (`463`), `src/app/actions/transactions.ts` (`444`), `src/lib/utils.ts` (`353`), `src/lib/financial-health.ts` (`268`) |
| **Oversized Test Files** | `src/lib/__tests__/rls.test.ts` (`279`), `src/lib/__tests__/ledger-rpcs.test.ts` (`265`) |

- **Note:** Currently `drift:check` warns without failing; new modules/splits must stay `<= 250 LOC` via the Strangler Pattern. *(Update `ADR-0003`: `src/lib/offline-sync.ts` is now `108 LOC` and `src/lib/store/use-app-store.ts` is `63 LOC`, leaving `24` files `> 250 LOC`.)*

### P2-4: Stale Stack & Migration Documentation in `README.md`

- **Evidence:** `README.md` (`5`, `67`, `75`, `190`, `204`) still states Next.js 15, GSAP, and `npm run db:push` (actual codebase uses Next.js `16.3.1`, `motion`, and `npm run db:migrate` against `supabase/migrations/*.sql`; `AGENTS.md` forbids `npm run db:push`).
- **Impact:** Misleads developers/tools about supported commands and dependencies (`db:push` risks clobbering SQL RLS/triggers/RPCs).

### P3-1: SQL Idempotency Pre-Check Race Window in `create_transfer`

- **Evidence:** `supabase/migrations/0012_transactional_ledger_rpcs.sql` (`create_transfer`, `52`–`63`) checks `EXISTS` before inserting rather than catching `unique_violation`.
- **Impact:** Low operational risk currently because client-side `activeSyncPromise` in `src/lib/offline-sync.ts` serializes sync retries; simultaneous server calls carrying identical deterministic transfer UUIDs could error instead of returning idempotently unless guarded with `EXCEPTION WHEN unique_violation`.

---

## 5. Recommended Next Sequence

1. **Immediate (Ops):** Confirm Vercel `DATABASE_URL` (`:6543`) and live deployment hash, then run live 2-user `rls.test.ts` against staging/test Supabase.
2. **Next Feature/Fix Batch (P1):** Add missing Zod schemas (`category.ts`, `createTransfer`, `createAccount`, `updateUserProfile`) + surface discarded errors, standardize soft-delete semantics (`deleted_at`) & fix `getRecurringBills` error swallowing, and add unit suites for `offline-sync.ts` + `use-app-store.ts` (and migrate `auth-validation.test.ts` / `financial-health.test.ts` to `node:test`).
3. **Hardening & Debt Reduction (P2–P3):** Switch `use-app-store.ts` optimistic math to `toCents`/`fromCents`, gate/remove hardcoded demo login credentials, drop legacy fallback in `getTransactions`, update `README.md`, and incrementally split top god files (`dashboard-client.tsx`, `accounts-client.tsx`, `offline-sync.ts`, `transactions.ts`).
