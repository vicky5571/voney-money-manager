# Hybrid Drizzle ORM Architecture Specification (Option 2, Scope 3)

- **Date:** 2026-12-18
- **Status:** Implemented Locally (Vercel `DATABASE_URL` `:6543` pending deploy)
- **Related ADR:** [0002-hybrid-drizzle-architecture.md](../../adr/0002-hybrid-drizzle-architecture.md)
- **Prior Security ADR:** [0001-harden-increment-account-balance.md](../../adr/0001-harden-increment-account-balance.md)

---

## 1. Goal & Scope

Adopt **Drizzle ORM** safely for the two areas where `@supabase/ssr` PostgREST falls short—**remaining non-atomic 2-step financial writes** and **heavy multi-table analytical reads**—while preserving Supabase Auth, RLS tenant boundaries, simple CRUD, and the transactional RPCs already hardened in migrations `0011` and `0012`.

### Out of Scope
- Rewriting authentication (`src/proxy.ts`, `src/app/actions/auth.ts`, `src/app/auth/callback/route.ts`).
- Replacing `0011`/`0012` PostgreSQL RPCs (`increment_account_balance`, `create_transfer`, `pay_recurring_bill`, `update_transaction`).
- Replacing `scripts/migrate.ts` or introducing `drizzle-kit push` (DDL, RLS policies, auth triggers, and RPCs stay in `supabase/migrations/*.sql`).
- Modifying client UI component props or visual behavior.

---

## 2. Database Pool & RLS Boundary

### 2.1 Supavisor-Safe Drizzle Client (`src/lib/db/index.ts`)
Because production and `.env.local` connect through Supabase's Supavisor **transaction pooler (`port 6543`)**, `postgres.js` must disable prepared statements and bound connection creation:

- Configure `postgres(connectionString, { prepare: false, max: 3, idle_timeout: 20, connect_timeout: 15 })`.
- Guard missing `DATABASE_URL` with an explicit startup error rather than a non-null assertion crash later.
- Cache the `postgres` client on `globalThis` in non-production environments to prevent connection exhaustion across Next.js HMR reloads.
- Keep `src/lib/db/index.ts` as an internal infrastructure module; Server Actions must **never** call `db` directly.

### 2.2 Mandatory RLS Transaction Wrapper (`src/lib/db/auth-db.ts`)
Direct `DATABASE_URL` connections authenticate as the `postgres` role (`BYPASSRLS`). To preserve PostgreSQL Row-Level Security on every Drizzle query, introduce:

```ts
export async function withAuthDb<T>(
  userId: string,
  fn: (tx: AuthDbTx) => Promise<T>,
): Promise<T>
```

Behavior inside `withAuthDb`:
1. Validate `userId` with a strict UUID regex before touching the database; throw `Not authenticated` if invalid or empty.
2. Open `db.transaction(async (tx) => { ... })`.
3. Execute one transaction-local context query matching Supabase's `auth.uid()` function (`request.jwt.claim.sub` and `request.jwt.claims`):
   - `SELECT set_config('role', 'authenticated', true), set_config('request.jwt.claim.sub', ${userId}, true), set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'authenticated' })}, true)`
4. Invoke `fn(tx)` and return its result. Because `is_local = true` is transaction-scoped, role and JWT state automatically reset before Supavisor reuses the pooled connection.

### 2.3 Schema & Decimal Precision (`src/lib/db/schema.ts`)
- Keep `src/lib/db/schema.ts` synchronized with `supabase/migrations/*.sql` (already includes `accounts.deletedAt`, `categories.scope`, `transactions.isSettled`, `transactions.deletedAt`, `budgets.deletedAt`, `recurringBills.deletedAt`).
- Drizzle maps `decimal(12, 2)` columns to `string`. Convert DB strings explicitly via `toCents()`, `fromCents()`, and `sumAmounts()` from `@/lib/utils` (or `Number(...)` at final JSON prop serialization boundaries) so Server Action return shapes stay identical to existing UI expectations.

---

## 3. Hybrid Layer Ownership Matrix

### 3.1 Stays on `@supabase/ssr` + `0011`/`0012` RPCs
- **Auth & routing:** `src/proxy.ts`, `src/app/actions/auth.ts`, `src/app/auth/callback/route.ts`, and `supabase.auth.getUser()` inside every Server Action.
- **Transactional RPC workflows:** `createTransfer`, `payRecurringBill`, `updateTransaction`.
- **Simple CRUD & paginated reads:**
  - `src/app/actions/accounts.ts`: `getAccounts`, `createAccount`, `updateAccount`, `deleteAccount`, `reorderAccounts` (note: also ensure `getAccounts` filters `.is("deleted_at", null)`).
  - `src/app/actions/categories.ts`: all functions.
  - `src/app/actions/recurring.ts`: `getRecurringBills`, `createRecurringBill`, `updateRecurringBill`, `deleteRecurringBill`.
  - `src/app/actions/budgets.ts`: `createBudget`, `updateBudget`, `deleteBudget`.
  - `src/app/actions/transactions.ts`: `getTransactions`, `getTransactionById`, `getTransactionCounts`, `getTransactionsForExport`.

### 3.2 Moves to Drizzle (`withAuthDb`)

#### A. Atomic Single-Transaction Mutations (Replacing 2-Step PostgREST/RPC Splits)
All four remaining non-atomic write actions execute inside `withAuthDb(user.id, async (tx) => { ... })`, organized into `<= 250 LOC` modules (`src/lib/transactions/balance-math.ts`, `src/lib/transactions/tx-writes.ts`, and `src/lib/accounts/adjust-balance-tx.ts`):

1. **`createTransaction` (`src/app/actions/transactions.ts`):**
   - Validate with `createTransactionSchema`.
   - Inside `withAuthDb(user.id, tx)`:
     - Verify `accounts` row exists for `user.id` and `deletedAt IS NULL` (locked `FOR UPDATE` when `isSettled` is true).
     - Verify `categories` row exists and belongs to `user.id`, `isDefault = true`, or `userId IS NULL`.
     - If `valid.id` is provided, insert with `.onConflictDoNothing({ target: transactions.id }).returning({ id: transactions.id })`; if 0 rows are returned, verify the existing row belongs to `user.id` (via `SELECT id FROM transactions WHERE id = valid.id AND user_id = user.id`)—return `{ success: true, id: valid.id }` if found, or throw if owned by another user—without adjusting balances twice or aborting the Postgres transaction.
     - Only when a new row was inserted and `isSettled` is true, update `accounts.balance = accounts.balance + normalizedDelta` inside the same `tx` (using `fromCents(toCents(delta))`).

2. **`settleTransaction` (`src/app/actions/transactions.ts`):**
   - Inside `withAuthDb(user.id, tx)`:
     - Select `transactions` row `FOR UPDATE` (`id`, `user_id`, `deletedAt IS NULL`). Throw `Transaction not found` if missing; return `{ success: true }` early if already settled.
     - Update `transactions.isSettled = true`, `updatedAt = now()`.
     - Update `accounts.balance` by signed `amount` (filtering `deletedAt IS NULL` and throwing if the account is missing/deleted so the transaction rolls back).

3. **`deleteTransaction` (`src/app/actions/transactions.ts`):**
   - Inside `withAuthDb(user.id, tx)`:
     - Select `transactions` row `FOR UPDATE` (`id`, `user_id`, `deletedAt IS NULL`). If missing, return early and revalidate paths.
     - Soft-delete `transactions.deletedAt = now()`.
     - If `isSettled !== false`, reverse `accounts.balance` in the same `tx` (filtering `deletedAt IS NULL` and throwing if account update affects 0 rows so soft-delete rolls back rather than leaving balance out of sync).

4. **`adjustAccountBalance` (`src/app/actions/accounts.ts`):**
   - Validate `newBalance` (`0 <= newBalance <= 1e12`, finite).
   - Inside `withAuthDb(user.id, tx)`:
     - Select `accounts` row `FOR UPDATE` (`id`, `user_id`, `deletedAt IS NULL`).
     - Compute `diffCents = toCents(newBalance) - toCents(account.balance)`. If `diffCents === 0`, return `{ adjusted: false, difference: 0, newBalance }`.
     - Resolve existing user/default `%Adjustment%` category for `type` (`income`/`expense`), or create `"Balance Adjustment"`, or fall back to `"Other"` / `"Other Income"`.
     - Insert adjustment transaction (`amount = fromCents(Math.abs(diffCents))`, `transactionDate = getJakartaToday()`).
     - Update `accounts.balance = fromCents(toCents(newBalance))` inside the same `tx`.

#### B. Typed Analytical Reads (`dashboard.ts` & `budgets.ts`)
Shared SQL predicate helpers live in `src/lib/db/predicates.ts` (SSOT for transfer exclusion: `LOWER(categories.name) = 'transfer' OR note LIKE 'Transfer to%' OR note LIKE 'Transfer from%'`).

1. **Shared Monthly Summary & `getDashboardData` (`src/lib/db/monthly-summary.ts`, `src/lib/db/dashboard-formatters.ts`, `src/lib/db/dashboard-analytics.ts`, `src/lib/db/health-analytics.ts`, `src/app/actions/dashboard.ts`, `src/app/actions/transactions.ts`):**
   - Extract one shared Drizzle monthly summary helper (`getMonthlyCashflowInTx` inside `tx`) used by `getDashboardData`, `getMonthSummary`, and `getMonthFinancialHealth` so `/` and `/transactions` never drift on personal vs. business net-profit math or transfer exclusion.
   - Inside `withAuthDb(user.id, async (tx) => { ... })`, replace raw-row fetches + JS aggregations with 8 targeted Drizzle aggregate/projection queries (keeping each module `<= 250 LOC`):
     1. Active accounts (`deletedAt IS NULL`, ordered by `createdAt`).
     2. Active `transactions` count (`deletedAt IS NULL`) and active `budgets` count (`deletedAt IS NULL`).
     3. Current-month personal vs. business income/expense + category breakdown (`SUM` / `GROUP BY` over `transactions` joined to `categories`, excluding transfers and `transactions.deletedAt IS NULL`).
     4. 30-day personal expense trend (`GROUP BY transaction_date`).
     5. Previous-month personal expense total (`SUM`).
     6. Active overlapping budgets joined with `categories` and SQL-aggregated spent totals (`SUM` of non-transfer expense transactions in `[budget.start_date, budget.end_date]`).
     7. Top 3 upcoming active recurring bills (`recurringBills.deletedAt IS NULL`, `isActive = true`).
     8. Latest 5 active `recentTransactions`.
   - Preserve the exact return object contract expected by `src/app/(main)/page.tsx` and `DashboardClient`.
   - Use `toCents`/`fromCents` when deriving totals from `decimal` strings.

2. **`getBudgets` & `getBudgetDetail` (`src/lib/db/budget-mappers.ts`, `src/lib/db/budget-analytics.ts`, `src/app/actions/budgets.ts`):**
   - `getBudgets(month?, year?)`: inside `withAuthDb(user.id, tx)`, query overlapping active budgets (`deletedAt IS NULL`) joined with `categories`, plus SQL-aggregated spent amounts (`SUM` of non-transfer `expense` transactions within each budget's `[start_date, end_date]` range). Preserve `BudgetQueryResult[]`.
   - `getBudgetDetail(id)`: inside `withAuthDb(user.id, tx)`, fetch active budget + category (`budgets.deletedAt IS NULL`) and its matching expense transactions (`transactions.deletedAt IS NULL`, ordered `transaction_date DESC`), build the daily pace/projection chart using existing Jakarta calendar helpers and `toCents`/`sumAmounts`, and return `BudgetDetailResult`.

---

## 4. Shared Helpers, Docs & Verification Plan

### 4.1 Shared Predicates (`src/lib/db/predicates.ts`)
- Centralize transfer detection (`notTransferSql`) and soft-delete filters so `dashboard.ts` and `budgets.ts` use identical rules.

### 4.2 Documentation Updates
- Update `AGENTS.md` and `docs/architecture-system-invariants.md` to document the explicit Hybrid Drizzle (`withAuthDb` + Supavisor `prepare: false`) vs. `@supabase/ssr` + SQL RPC boundary, and update the God-file line counts once `dashboard.ts` / `budgets.ts` / `transactions.ts` shrink.

### 4.3 Verification Strategy (`node:test`)
- **Unit tests (`src/lib/__tests__/auth-db.test.ts`):** verify `withAuthDb` rejects non-UUID `userId`, issues `SET LOCAL ROLE authenticated` + both `set_config` calls before executing the callback, and cleans up / propagates errors without swallowing.
- **Unit tests for Drizzle write/read mappers:** verify decimal conversion (`toCents`/`fromCents`), idempotent conflict handling (`.onConflictDoNothing` + ownership verification) in `createTransaction`, early exit on already-settled/deleted rows, `adjustAccountBalance` zero-diff skip, and dashboard/budget SQL row mapping.
- **Live RLS integration test (`src/lib/__tests__/rls.test.ts`):** add an env-gated check verifying `withAuthDb(userAId, ...)` cannot read or mutate User B's rows when `DATABASE_URL` + Supabase test keys are present.
- **Full gates:** `npm test`, `npx tsc --noEmit`, and `npm run lint` must all exit `0`.

### 4.4 Deployment Prerequisites
- Ensure `DATABASE_URL` (Supavisor `:6543`) is configured in Vercel runtime environment variables before deploying Hybrid Drizzle Server Actions.
- Apply pending SQL migrations (`0011` and `0012`) via `npm run db:migrate` alongside deploying commit `b7410dc` / this feature.
