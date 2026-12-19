# SESSION_STATE.md — voney-money-manager

> **Update this file BEFORE ending every session.** Next session reads this first.

---

## Current Status

**Date:** 2026-12-19  
**Active Branch:** `vicky`  
**Deployment Status:** **REMOTE MIGRATIONS `0011` / `0012` APPLIED (`2026-12-18T15:26:56Z`); `0013` WRITTEN LOCALLY (PENDING `npm run db:migrate` + DEPLOY); VERIFICATION GATES GREEN**

---

## Completed Recently (`2026-12-18` – `2026-12-19`)

1. **Consistent Soft-Delete (`deleted_at`) & Archive-Only Account Deletion (`ADR-0004`, Option B, `P1-2`):**
   - **Migration `0013` (`Task 1`):** Added `supabase/migrations/0013_archived_account_ledger_support.sql` replacing `public.update_transaction` (same signature/grants, zero `p_user_id`) so keeping or reversing `v_old_tx.account_id` succeeds when archived while moving *into* a different archived account stays blocked. Added `archived-account-migration.test.ts` (`3` tests).
   - **Core Helpers & `tx-writes` (`Task 2`):** Added `src/lib/accounts/account-label.ts` (`8 LOC`) and `src/lib/accounts/delete-account-tx.ts` (`71 LOC`), and relaxed `isNull(accounts.deletedAt)` strictly on existing-tx balance reconciliation in `settleTransactionInTx` and `deleteTransactionInTx` (`createTransactionInTx` stays strict). Added `account-label.test.ts` (`2`), `delete-account-tx.test.ts` (`3`), and `tx-writes-archived.test.ts` (`1`).
   - **Server Actions (`Task 3`):** Rewired `deleteAccount` to `withAuthDb` + `deleteAccountInTx` (locking active accounts `FOR UPDATE`, guarding `activeAccounts.length <= 1`, soft-deleting active `recurring_bills`, preserving `transactions`, revalidating `/recurring`); converted `deleteBudget` and `deleteRecurringBill` to soft-delete; added `.is("deleted_at", null)` to `updateAccount`, `reorderAccounts`, `updateBudget`, `assertAccountOwnership`, `getRecurringBills`, and `updateRecurringBill`; made `getRecurringBills` throw on DB error instead of returning `[]`.
   - **UI Labels, Edit Safety & Drift (`Tasks 4–5`):** Applied `formatAccountDisplayName` across `getTransactions`, `getTransactionsForExport`, `dashboard-queries.ts`/`dashboard-formatters.ts` (`recentTxRows`/`mapRecentTransactions`), and `budget-analytics.ts`; kept archived `<option>` visible in `src/app/(main)/transactions/[id]/edit/page.tsx`; updated delete confirmation copy + non-zero balance warning in `src/components/accounts-client.tsx`; registered `account-label.ts` and `delete-account-tx.ts` (`hardFail: true`) in `scripts/drift-check.ts`.
2. **Offline Sync & Optimistic Store Testability (`ADR-0003`, Option B, `P1-3`):**
   - **Offline Queue DI Extraction & Fixes (`Tasks 1–2`):** Extracted `src/lib/offline-sync/{types,queue-storage,sync-runner}.ts` (`176`, `214`, `177 LOC`) and slimmed `src/lib/offline-sync.ts` (`108 LOC`) into a backwards-compatible browser facade. Fixed the retry-burn loop (per-pass `attemptedTxIds`/`attemptedTrIds`), corrupt JSON silent overwrite (`${key}_corrupt_backup` + `voney:offline-queue-corrupted` event), inconsistent transfer fallback ID (`offline_tr_${generateUuid()}`), and mutex check order (`activeSyncPromise` checked before `isOnline()`). Added `offline-sync-storage.test.ts` (`6` tests) and `offline-sync-runner.test.ts` (`6` tests).
   - **Optimistic Store Pure Reducers & Fixes (`Task 3`):** Extracted `src/lib/store/{store-types,optimistic-reducers,rehydrate-reducer}.ts` (`97`, `242`, `70 LOC`) and slimmed `src/lib/store/use-app-store.ts` (`63 LOC`). Preserved `dashboardTotalBalance === null`, guarded `optimisticSettleTransaction` against double-settle, marked rehydrated items `affectsCache: false` to prevent phantom subtractions on delete/quarantine, and shared `buildTransferCachePair`. Added `app-store.test.ts` (`6` tests).
   - **Legacy Tests & Safe RLS Gating (`Task 4`):** Migrated `auth-validation.test.ts` (`17` cases) and `financial-health.test.ts` (`5` cases, pinned `referenceDate`) to `node:test`. Gated `rls.test.ts` Tests 2 & 3 behind `SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS === '1'` and added `test:rls:anon` (`1` passed live) & `test:rls` scripts in `package.json`.
   - **Drift Check & Invariants (`Task 5`):** Registered all 8 new/slimmed modules in `scripts/drift-check.ts` (`hardFail: true`), removed `offline-sync.ts` & `use-app-store.ts` from the god-file list, and corrected the retry description in `docs/architecture-system-invariants.md`.
3. **Hybrid Drizzle ORM Architecture (`ADR-0002`, Option 2 / Scope 3):**
   - **Supavisor Pool & RLS Wrapper (`Task 1`):** Created `src/lib/db/pool-options.ts` (`prepare: false`, `max: 3`, `idle_timeout: 20`, `connect_timeout: 15`), refactored `src/lib/db/index.ts` (lazy `getDb()` + Proxy `db` with non-prod `globalThis` HMR singleton so importing without `DATABASE_URL` in tests/builds never crashes at module load), and added `src/lib/db/auth-db.ts` (`withAuthDb` / `executeWithAuthDb` injecting transaction-local `authenticated` role + JWT claims).
   - **Shared Predicates & Monthly Summary (`Task 2`):** Added `src/lib/db/predicates.ts` (`notTransferSql`, `isCategoryAccessible`, `isTransferRecord`, `activeUserTxWhere`) and `src/lib/db/monthly-summary.ts` (`computeMonthlyCashflowFromBuckets`, `getMonthlyCashflowInTx`).
   - **Atomic Single-Transaction Writes (`Task 3`):** Added `src/lib/transactions/balance-math.ts`, `src/lib/transactions/tx-writes.ts`, and `src/lib/accounts/adjust-balance-tx.ts`. Rewired `createTransaction`, `settleTransaction`, `deleteTransaction` (`src/app/actions/transactions.ts`) and `adjustAccountBalance` (`src/app/actions/accounts.ts`) to execute atomically inside `withAuthDb`. Added `.is("deleted_at", null)` to `getAccounts()` and `deleteAccount()`'s account count query.
   - **SQL-Aggregated Analytical Reads (`Task 4`):** Added `src/lib/db/budget-mappers.ts`, `src/lib/db/dashboard-formatters.ts`, `src/lib/db/dashboard-queries.ts`, `src/lib/db/dashboard-analytics.ts`, `src/lib/db/health-analytics.ts`, and `src/lib/db/budget-analytics.ts` (all `<= 250 LOC`). Rewired `getDashboardData`, `getMonthSummary`, `getMonthFinancialHealth`, `getBudgets`, and `getBudgetDetail` to `withAuthDb` while preserving exported TypeScript contracts. Shrank `dashboard.ts` (`53 LOC`), `budgets.ts` (`233 LOC`), `accounts.ts` (`189 LOC`), and `transactions.ts` (`444 LOC`).
   - **RLS Test, Drift Enforcement & Docs (`Task 5`):** Added env-gated `withAuthDb` cross-tenant isolation test to `src/lib/__tests__/rls.test.ts`, enforced no raw `@/lib/db` imports in `src/app`/`src/components` + registered all new `<= 250 LOC` modules in `scripts/drift-check.ts`, and synced `AGENTS.md`, `docs/architecture-system-invariants.md`, and `CHANGELOG.md`.
4. **Previous Commits (`125b585`, `b7410dc`):**
   - Ported `vrello-up` governance/drift checks (`125b585`) and hardened `0011`/`0012` SQL RPCs, React 19 hooks, auth redirect sanitization, static-only `sw.js`, and `Asia/Jakarta` calendar helpers (`b7410dc`).

---

## Pending / Next Pickup Instructions

1. **Remote Deployment & Live RLS Verification (Verify Runtime Parity):**
   - `public._migrations` on the configured database already has `0001`–`0012` applied (`0011` at `2026-12-18T15:26:55.120Z`, `0012` at `2026-12-18T15:26:56.175Z`).
   - **Vercel Runtime Env Prerequisite:** Confirm `DATABASE_URL` in Vercel **Production & Preview** environment variables uses Supabase's Supavisor **transaction pooler** connection string (`port 6543`, `?pgbouncer=true` / `prepare: false` supported). Never use direct `:5432` in serverless runtime.
   - Confirm live Vercel deployment is on `1bd8b31` (`e23b6ac` Hybrid Drizzle + `0011`/`0012` callers).
   - Verify live cross-tenant isolation against staging/test Supabase via `npx tsx --env-file=.env.local --test src/lib/__tests__/rls.test.ts` (requires `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `DATABASE_URL`).
2. **Remaining Issues Backlog (`docs/audit-remaining-issues.md`):**
   - **`P1-2` Implemented Locally (`ADR-0004`, Option B — pending `0013` deploy):** Soft-delete standardization, atomic wallet archiving, `0013` migration, `(Archived)` labels, edit-page preservation, and `getRecurringBills` error propagation are complete (`npm run drift:check`, `npm test` `99` passed/`0` failed/`3` skipped, `lint`, `build:check`, and `next build` green). Apply `supabase/migrations/0013_archived_account_ledger_support.sql` via `npm run db:migrate` alongside Vercel deploy.
   - **`P1-3` Implemented Locally (`ADR-0003`):** Offline-sync/store testability refactor, bug fixes, `node:test` migrations, and RLS gating are complete (`npm run drift:check`, `npm test` `90` passed/`0` failed/`3` skipped, `npm run test:rls:anon` `1` passed, `lint`, `build:check`, and `next build` green). Only staging 2-user live RLS execution remains pending a non-prod Supabase target.
   - See `docs/audit-remaining-issues.md` for remaining items (`P1-1`: CRUD Zod validation & discarded errors; `P2`–`P3`: client float math, hardcoded demo credentials, `README.md` drift, and `24` remaining god files `>250 LOC`).
