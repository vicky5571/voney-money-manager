# SESSION_STATE.md — voney-money-manager

> **Update this file BEFORE ending every session.** Next session reads this first.

---

## Current Status

**Date:** 2026-12-18  
**Active Branch:** `vicky`  
**Deployment Status:** **REMOTE MIGRATIONS `0011` / `0012` APPLIED (`2026-12-18T15:26:56Z`); LOCAL BUILD & TESTS GREEN — VERCEL `DATABASE_URL` (`:6543`) & LIVE DEPLOY VERIFICATION PENDING**

---

## Completed Recently (`2026-12-18`)

1. **Hybrid Drizzle ORM Architecture (`ADR-0002`, Option 2 / Scope 3):**
   - **Supavisor Pool & RLS Wrapper (`Task 1`):** Created `src/lib/db/pool-options.ts` (`prepare: false`, `max: 3`, `idle_timeout: 20`, `connect_timeout: 15`), refactored `src/lib/db/index.ts` (lazy `getDb()` + Proxy `db` with non-prod `globalThis` HMR singleton so importing without `DATABASE_URL` in tests/builds never crashes at module load), and added `src/lib/db/auth-db.ts` (`withAuthDb` / `executeWithAuthDb` injecting transaction-local `authenticated` role + JWT claims).
   - **Shared Predicates & Monthly Summary (`Task 2`):** Added `src/lib/db/predicates.ts` (`notTransferSql`, `isCategoryAccessible`, `isTransferRecord`, `activeUserTxWhere`) and `src/lib/db/monthly-summary.ts` (`computeMonthlyCashflowFromBuckets`, `getMonthlyCashflowInTx`).
   - **Atomic Single-Transaction Writes (`Task 3`):** Added `src/lib/transactions/balance-math.ts`, `src/lib/transactions/tx-writes.ts`, and `src/lib/accounts/adjust-balance-tx.ts`. Rewired `createTransaction`, `settleTransaction`, `deleteTransaction` (`src/app/actions/transactions.ts`) and `adjustAccountBalance` (`src/app/actions/accounts.ts`) to execute atomically inside `withAuthDb`. Added `.is("deleted_at", null)` to `getAccounts()` and `deleteAccount()`'s account count query.
   - **SQL-Aggregated Analytical Reads (`Task 4`):** Added `src/lib/db/budget-mappers.ts`, `src/lib/db/dashboard-formatters.ts`, `src/lib/db/dashboard-queries.ts`, `src/lib/db/dashboard-analytics.ts`, `src/lib/db/health-analytics.ts`, and `src/lib/db/budget-analytics.ts` (all `<= 250 LOC`). Rewired `getDashboardData`, `getMonthSummary`, `getMonthFinancialHealth`, `getBudgets`, and `getBudgetDetail` to `withAuthDb` while preserving exported TypeScript contracts. Shrank `dashboard.ts` (`53 LOC`), `budgets.ts` (`233 LOC`), `accounts.ts` (`189 LOC`), and `transactions.ts` (`444 LOC`).
   - **RLS Test, Drift Enforcement & Docs (`Task 5`):** Added env-gated `withAuthDb` cross-tenant isolation test to `src/lib/__tests__/rls.test.ts`, enforced no raw `@/lib/db` imports in `src/app`/`src/components` + registered all new `<= 250 LOC` modules in `scripts/drift-check.ts`, and synced `AGENTS.md`, `docs/architecture-system-invariants.md`, and `CHANGELOG.md`.
2. **Previous Commits (`125b585`, `b7410dc`):**
   - Ported `vrello-up` governance/drift checks (`125b585`) and hardened `0011`/`0012` SQL RPCs, React 19 hooks, auth redirect sanitization, static-only `sw.js`, and `Asia/Jakarta` calendar helpers (`b7410dc`).

---

## Pending / Next Pickup Instructions

1. **Remote Deployment & Live RLS Verification (Verify Runtime Parity):**
   - `public._migrations` on the configured database already has `0001`–`0012` applied (`0011` at `2026-12-18T15:26:55.120Z`, `0012` at `2026-12-18T15:26:56.175Z`).
   - **Vercel Runtime Env Prerequisite:** Confirm `DATABASE_URL` in Vercel **Production & Preview** environment variables uses Supabase's Supavisor **transaction pooler** connection string (`port 6543`, `?pgbouncer=true` / `prepare: false` supported). Never use direct `:5432` in serverless runtime.
   - Confirm live Vercel deployment is on `1bd8b31` (`e23b6ac` Hybrid Drizzle + `0011`/`0012` callers).
   - Verify live cross-tenant isolation against staging/test Supabase via `npx tsx --env-file=.env.local --test src/lib/__tests__/rls.test.ts` (requires `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `DATABASE_URL`).
2. **Remaining Issues Backlog (`docs/audit-remaining-issues.md`):**
   - See `docs/audit-remaining-issues.md` for the full prioritized audit (`P1`: CRUD Zod validation & discarded errors, `deleted_at` soft-delete inconsistency, `offline-sync.ts`/`use-app-store.ts` test gaps; `P2`–`P3`: client float math, hardcoded demo credentials, `README.md` drift, and `26` god files `>250 LOC` including `dashboard-client.tsx`, `transactions.ts`, `accounts-client.tsx`).
