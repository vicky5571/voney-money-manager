# SESSION_STATE.md — voney-money-manager

> **Update this file BEFORE ending every session.** Next session reads this first.

---

## Current Status

**Date:** 2026-12-18  
**Active Branch:** `vicky`  
**Deployment Status:** **CODE & LOCAL TESTS COMPLETE; VERIFIED LOCALLY — VERCEL `DATABASE_URL` (`:6543`) & REMOTE MIGRATIONS `0011` / `0012` PENDING DEPLOY**  
**Working Tree Note:** `.serena/project.yml` is a pre-existing local Serena config edit excluded from feature commits.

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

1. **Remote Deployment & Migration (Coordinated — Blocking Live Deploy):**
   - **Vercel Runtime Env Prerequisite:** Set `DATABASE_URL` in Vercel **Production & Preview** environment variables to Supabase's Supavisor **transaction pooler** connection string (`port 6543`, `?pgbouncer=true` / `prepare: false` supported). Never use direct `:5432` in serverless runtime.
   - Deploy the updated Next.js app to Vercel alongside running `npm run db:migrate` against the target Supabase database (`0011` drops the legacy 3-arg `increment_account_balance` overload; `0012` adds transactional RPCs).
   - Verify live cross-tenant isolation against staging/test Supabase via `npx tsx --env-file=.env.local --test src/lib/__tests__/rls.test.ts` (requires `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, and `DATABASE_URL`).
2. **Ongoing Refactor Backlog (Warn-Only in `drift:check`):**
   - Remaining god files `>250 LOC` in `docs/architecture-system-invariants.md` (`dashboard-client.tsx`, `transactions.ts`, `accounts-client.tsx`, etc.) remain slated for Strangler Pattern decomposition.
