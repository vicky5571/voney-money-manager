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

| Priority | Category | Count | Summary | Status |
| :--- | :--- | :---: | :--- | :--- |
| **P0** | Critical / Data Loss / Cross-Tenant Leak | **0** | Initial `0008` RPC and split-ledger risks resolved by `0011`, `0012`, and `withAuthDb`. | Resolved (`0011`, `0012`, `b7410dc`, `e23b6ac`) |
| **P1** | High — Validation, Soft Deletes, Test Gaps, Ops Gate | **4** | Unvalidated CRUD/profile actions & ignored errors; hard deletes & missing `deleted_at` filters; zero tests on `offline-sync.ts`/`use-app-store.ts` & skipped live 2-user `rls.test.ts`; remote Vercel `:6543` check. | Mostly Resolved (`P1-1`, `P1-2` done; `P1-3` non-prod `test:rls` & Vercel `:6543` check open) |
| **P2** | Medium — Precision, Hygiene, Tech Debt, Docs | **5** | Client optimistic float math; hardcoded login demo credentials; legacy schema fallback in `getTransactions` + online-only Capacitor `server.url`; 26 files `> 250 LOC`; stale `README.md`. | Mostly Resolved (`P2-1`, `P2-2` + APK `60263c5`, `P2-4` done; `P2-3` paused at `25` files) |
| **P3** | Low — Edge Concurrency | **1** | `create_transfer` SQL pre-check `EXISTS` vs `unique_violation` guard on concurrent same-UUID calls. | Implemented Locally (`0014` pending `db:migrate` + non-prod race check) |

---

## 3. Operational & Deployment Checklist (Verify Remote Runtime)

> Not code defects, but required to prove production parity with `HEAD` (`1bd8b31`) and applied migrations (`0001`–`0012`).

1. **Vercel `DATABASE_URL` Pooler Port:** Confirm Vercel **Production & Preview** environment variables configure `DATABASE_URL` on Supavisor transaction pooler (`port 6543`, compatible with `prepare: false`), never `:5432`.
2. **Vercel Live Revision:** Confirm production Vercel deployment matches `HEAD` (`1bd8b31` / `e23b6ac`) so serverless actions match the applied `0011` and `0012` SQL functions.
3. **Live 2-User RLS Execution:** Run `src/lib/__tests__/rls.test.ts` against a non-production/staging Supabase instance with `SUPABASE_SERVICE_ROLE_KEY` set so the 3 currently env-skipped cross-tenant `withAuthDb` / RPC tests execute end-to-end.

---

## 4. Detailed Remaining Findings

### P1-1: Unvalidated Server Actions, Discarded Errors & Dead Revalidation Path *(Resolved Locally)*

- **Status:** Created `src/lib/validations/category.ts`, extended `account.ts`, `transaction.ts` (`YYYY-MM-DD` date + `createTransferSchema` accepting `offline_tr_<uuid>`), and `auth.ts` (`updateProfileSchema`), rewired all 4 Server Actions (`categories.ts`, `transactions.ts`, `accounts.ts`, `auth.ts`) to inspect every `{ error }` return (`deleteCategory` lookup, `reorderCategories`/`reorderAccounts`, `supabase.auth.updateUser`), replaced dead `revalidatePath('/categories')` with `'/'` and `'/transactions'`, and added `src/lib/__tests__/p1-validations.test.ts` (`5` tests). All local verification gates passed (`npm test`: `104` passed, `0` failed, `3` env-gated skipped).

### P1-2: Soft-Delete (`deleted_at`) Inconsistency & Swallowed Read Error *(Resolved Locally — `ADR-0004`)*

- **Status:** Soft-delete standardization across `accounts`, `budgets`, and `recurring_bills`, atomic `deleteAccountInTx` archiving (soft-deleting active `recurring_bills` while preserving `transactions`), migration `0013_archived_account_ledger_support.sql`, `tx-writes.ts` archived-account reconciliation, `(Archived)` display labels + edit-page option preservation, delete warning copy, and `getRecurringBills()` error propagation are **implemented and verified locally**.
- **Remaining:** None locally or in DB (`0013` applied `2026-12-19T12:23:40.740Z`). Confirm Vercel deploy matches `b32478b`+.

### P1-3: Critical Test Gaps & Non-Standard Test Wrappers *(Mostly Resolved — `ADR-0003`)*

- **Status:** Offline-sync DI extraction + bug fixes (`offline-sync-storage.test.ts` `6` tests, `offline-sync-runner.test.ts` `6` tests), optimistic store reducer extraction + bug fixes (`app-store.test.ts` `6` tests), `node:test` migration (`auth-validation.test.ts` `17` cases, `financial-health.test.ts` `5` cases), and `SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS=1` gating + `npm run test:rls:anon` (`1` passed live) are **implemented and verified locally**.
- **Remaining:** Live 2-user cross-tenant `rls.test.ts` execution (`npm run test:rls` with `SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS=1`) still awaits a dedicated non-production/staging Supabase target with `SUPABASE_SERVICE_ROLE_KEY`.

### P2-1: Client Optimistic Balance & Summary Float Arithmetic *(Resolved Locally)*

- **Status:** Replaced raw floating-point arithmetic in `src/lib/store/optimistic-reducers.ts` (`applyAddTransaction`, `applySettleTransaction`, `applyDeleteTransaction`; moved from `use-app-store.ts` in `ADR-0003`) with a file-local `shiftMoney` helper backed by `toCents()` (`243` -> `234 LOC`, `hardFail: true`). Added float-drift regression coverage in `src/lib/__tests__/app-store.test.ts` (`7/7` pass).

### P2-2: Hardcoded Demo Credentials, Legacy Column Fallback & Network-Coupled APK Shell *(Resolved Locally — Demo Card Kept Per Decision `1 = C`)*

- **Resolution (`2026-12-22`):**
  - **Demo Login Card (`1 = C` — Accepted Tradeoff):** Intentionally retained on `src/app/(auth)/login/page.tsx` (`scripts/seed-demo.ts`, `scripts/copy-demo-account.ts`) for public portfolio demonstration; personal/family accounts remain isolated via PostgreSQL RLS and `0011`–`0013` RPC hardening.
  - **Legacy Fallback Removed:** Deleted the obsolete `is_settled` / `scope` fallback query (`PGRST204` / `42703` / `fallbackQuery`) from `getTransactions` in `src/app/actions/transactions.ts` (`460` -> `417 LOC`); schema errors now throw loudly.
  - **Capacitor Offline Error Screen (`2 = A`):** Added tracked `capacitor-web/offline.html` (`114 LOC`, zero external assets, retries live URL via `window.location.replace()`) and wired `webDir: 'capacitor-web'` + `server.errorPath: 'offline.html'` in `capacitor.config.ts`. Android APK receives the screen after running `npx cap sync android` + rebuilding the APK.
  - **Contract Test:** `src/lib/__tests__/capacitor-offline-contract.test.ts` (`3/3` passing).

### P2-3: God-File Maintainability Backlog (`26` Files Exceed `250 LOC`)

Observed `wc -l` counts at `HEAD` (`1bd8b31`):

| Domain | Files (`LOC`) | Status |
| :--- | :--- | :--- |
| **Main Pages & Modals** | `src/components/dashboard-client.tsx` (`1177`), `src/components/accounts-client.tsx` (`883`), `src/app/(main)/transactions/page.tsx` (`732`), `src/app/(main)/add/page.tsx` (`663`), `src/components/profile-client.tsx` (`660`), `src/components/category-manager-sheet.tsx` (`658`), `src/components/recurring-bills-client.tsx` (`599`), `src/components/financial-health-card.tsx` (`540`), `src/app/(main)/transactions/[id]/edit/page.tsx` (`537`), `src/components/budgets-client.tsx` (`511`), `src/components/category-grid.tsx` (`453`), `src/components/budget-detail-client.tsx` (`334`), `src/components/change-password-modal.tsx` (`325`), `src/app/(auth)/reset-password/page.tsx` (`300`), `src/components/speed-keypad.tsx` (`288`), `src/app/(auth)/login/page.tsx` (`283`), `src/components/transaction-detail-sheet.tsx` (`273`), `src/components/pwa-provider.tsx` (`267`), `src/components/balance-adjustment-modal.tsx` (`257`) | Paused (`dashboard-client.tsx` & `accounts-client.tsx` warned in `drift:check`) |
| **Core Actions, State & Utils** | `src/lib/offline-sync.ts` (`508`), `src/lib/store/use-app-store.ts` (`463`), `src/app/actions/transactions.ts` (`444`), `src/lib/utils.ts` (`353`), `src/lib/financial-health.ts` (`268`) | Partial (`offline-sync.ts` `109`, `use-app-store.ts` `64`, `transactions.ts` `220` done; `utils.ts`, `financial-health.ts` + `auth.ts` `253` remain) |
| **Oversized Test Files** | `src/lib/__tests__/rls.test.ts` (`279`), `src/lib/__tests__/ledger-rpcs.test.ts` (`265`) | Paused (`app-store.test.ts` also now `324`) |

- **Note:** Currently `drift:check` warns without failing; new modules/splits must stay `<= 250 LOC` via the Strangler Pattern. *(Updates: `ADR-0003` slimmed `src/lib/offline-sync.ts` to `109 LOC` and `src/lib/store/use-app-store.ts` to `64 LOC`; `P2-3` Round 1 split `src/app/actions/transactions.ts` to `220 LOC` (`hardFail: true`), leaving `25` files `> 250 LOC` across `src/` — `22` production + `3` test files including `app-store.test.ts` and `auth.ts` — and only `2` warnings in `drift:check`.)*

### P2-4: Stale Stack & Migration Documentation in `README.md` *(Resolved Locally)*

- **Status:** Rewrote `README.md` to reflect Next.js `16.3.1` / React `19.2.8` / `src/proxy.ts`, `motion` (replacing GSAP), Zustand v5, Zod v4, `Asia/Jakarta` + cents helpers, hybrid Drizzle (`withAuthDb` on `:6543`) + `@supabase/ssr`/SQL RPCs (`0001`–`0013`), `recurring_bills` soft deletes, Node `20.6+`, `:5432` vs `:6543` guidance, `npm run db:migrate` (with explicit warning against `npm run db:push`), current `npm test` / `drift:check` / `test:rls*` commands, `capacitor-web/offline.html` + stale APK rebuild notice, `/login` Demo Account mention (no password literals), live repo tree, and factual `"private": true` / no `LICENSE` status. See `docs/superpowers/specs/2026-12-22-p2-4-readme-sync-design.md`.

### P3-1: SQL Idempotency Pre-Check Race Window in `create_transfer` *(Implemented Locally — Remote `0014` Pending `db:migrate`)*

- **Status (`2026-12-22`, `ADR-0005` Option C):** Added `supabase/migrations/0014_create_transfer_idempotency_guard.sql` (leaving immutable `0012` untouched) preserving the exact 7-parameter signature, grants, and pre-lock `EXISTS` check while wrapping `FOR UPDATE`, post-lock `EXISTS`, category insert, both `UPDATE public.accounts`, and `INSERT INTO public.transactions` inside one `BEGIN ... EXCEPTION WHEN unique_violation` subtransaction block (`already_exists: true` only when `p_out_tx_id` is owned by `auth.uid()`, otherwise `RAISE;`). Guarded by `src/lib/__tests__/create-transfer-migration.test.ts` (`2/2` pass). Remote `npm run db:migrate` (awaiting user approval) and a non-prod 2-connection race smoke test remain pending.

---

## 5. Recommended Next Sequence

1. **Immediate (Ops):** Confirm Vercel `DATABASE_URL` (`:6543`) and live deployment hash, then run live 2-user `rls.test.ts` against staging/test Supabase.
2. **Next Feature/Fix Batch (P1):** Add missing Zod schemas (`category.ts`, `createTransfer`, `createAccount`, `updateUserProfile`) + surface discarded errors, standardize soft-delete semantics (`deleted_at`) & fix `getRecurringBills` error swallowing, and add unit suites for `offline-sync.ts` + `use-app-store.ts` (and migrate `auth-validation.test.ts` / `financial-health.test.ts` to `node:test`).
3. **Hardening & Debt Reduction (P2–P3):** Switch `use-app-store.ts` optimistic math to `toCents`/`fromCents`, gate/remove hardcoded demo login credentials, drop legacy fallback in `getTransactions`, update `README.md`, and incrementally split top god files (`dashboard-client.tsx`, `accounts-client.tsx`, `offline-sync.ts`, `transactions.ts`).
