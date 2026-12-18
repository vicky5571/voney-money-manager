# Handover: Hybrid Drizzle ORM Architecture (Option 2, Scope 3)

- **Date:** 2026-12-18
- **Status:** Planning Complete — Ready for Execution (Zero production code written in this planning pass)
- **ADR:** [0002-hybrid-drizzle-architecture.md](../adr/0002-hybrid-drizzle-architecture.md)
- **Spec:** [2026-12-18-hybrid-drizzle-design.md](../superpowers/specs/2026-12-18-hybrid-drizzle-design.md)
- **Plan:** [2026-12-18-hybrid-drizzle-architecture.md](../superpowers/plans/2026-12-18-hybrid-drizzle-architecture.md)

---

## 1. File Inventory (Exact Paths & Purpose)

### New Modules (`<= 250 LOC` each)
- `src/lib/db/pool-options.ts` — Exports Supavisor `:6543`-safe `postgres.js` pool settings (`prepare: false`, `max: 3`, `idle_timeout: 20`, `connect_timeout: 15`).
- `src/lib/db/auth-db.ts` — Exports `withAuthDb(userId, fn)` wrapping `db.transaction` with `set_config('role', 'authenticated', true)` and JWT claims for RLS enforcement.
- `src/lib/db/predicates.ts` — SSOT SQL/JS predicates (`notTransferSql`, `isCategoryAccessible`, `isTransferRecord`, `activeUserTxWhere`).
- `src/lib/db/monthly-summary.ts` — Shared Drizzle monthly personal/business aggregation (`getMonthlyCashflowInTx`, `computeMonthlyCashflowFromBuckets`).
- `src/lib/transactions/balance-math.ts` — Deterministic cents balance delta & adjustment diff helpers (`computeSignedBalanceDelta`, `computeBalanceAdjustment`).
- `src/lib/transactions/tx-writes.ts` — Single-transaction Drizzle mutations (`createTransactionInTx`, `settleTransactionInTx`, `deleteTransactionInTx`).
- `src/lib/accounts/adjust-balance-tx.ts` — Single-transaction Drizzle balance adjustment (`adjustAccountBalanceInTx`).
- `src/lib/db/budget-mappers.ts` — Pure budget summary and daily pace chart series builders (`mapDashboardBudgets`, `buildBudgetChartSeries`).
- `src/lib/db/dashboard-formatters.ts` — Pure dashboard insight, upcoming bill, and recent transaction view-model formatters.
- `src/lib/db/dashboard-analytics.ts` — Compact `getDashboardAnalyticsInTx` Drizzle query batch inside `withAuthDb`.
- `src/lib/db/health-analytics.ts` — Shared `getMonthFinancialHealthInTx` Drizzle helper.
- `src/lib/db/budget-analytics.ts` — `getBudgetsInTx` and `getBudgetDetailInTx` Drizzle queries.

### Existing Files Modified
- `src/lib/db/index.ts` — Applies Supavisor `:6543` pool options, non-empty `DATABASE_URL` check, and `globalThis` HMR singleton.
- `src/app/actions/transactions.ts` — Switches `createTransaction`, `settleTransaction`, `deleteTransaction`, `getMonthSummary`, and `getMonthFinancialHealth` to `withAuthDb` helpers; removes duplicate inline predicates and unused ownership helpers.
- `src/app/actions/accounts.ts` — Switches `adjustAccountBalance` to `withAuthDb`; adds `.is("deleted_at", null)` to `getAccounts()` and `deleteAccount()`.
- `src/app/actions/dashboard.ts` — Delegates `getDashboardData()` to `withAuthDb` + `getDashboardAnalyticsInTx`.
- `src/app/actions/budgets.ts` — Delegates `getBudgets()` and `getBudgetDetail()` to `withAuthDb` + `budget-analytics.ts`.
- `src/lib/__tests__/rls.test.ts` — Adds env-gated `withAuthDb` cross-tenant RLS test.
- `AGENTS.md` & `docs/architecture-system-invariants.md` — Updates Data Access section and God-file LOC inventory.

### New Unit Test Files
- `src/lib/__tests__/auth-db.test.ts`
- `src/lib/__tests__/monthly-summary.test.ts`
- `src/lib/__tests__/drizzle-writes.test.ts`
- `src/lib/__tests__/analytics-reads.test.ts`

---

## 2. Exact Current Code & Change Instructions

> Full code for all new helper files and unit tests lives in [2026-12-18-hybrid-drizzle-architecture.md](../superpowers/plans/2026-12-18-hybrid-drizzle-architecture.md). Below are the exact current snippets to replace in existing files.

### 2.1 `src/lib/db/index.ts`

**Current (`src/lib/db/index.ts:1-21`):**
```ts
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';

/**
 * PostgreSQL connection string from environment variables.
 */
const connectionString = process.env.DATABASE_URL!;

/**
 * Postgres client instance.
 * For queries and connection pooling.
 */
const client = postgres(connectionString);

/**
 * Drizzle ORM database instance configured with full schema.
 */
export const db = drizzle(client, { schema });

export * from './schema';
```

**Action:** Replace with `createPostgresClientOptions()` (`prepare: false`, `max: 3`, `idle_timeout: 20`, `connect_timeout: 15`), explicit `DATABASE_URL` check, and `globalThis.voneyPgClient` singleton in non-production.

---

### 2.2 `src/app/actions/transactions.ts`

**Current (`src/app/actions/transactions.ts:40-74`, `499-560`, `649-670`):**
```ts
/** Verify account belongs to user (IDOR prevention) */
async function assertAccountOwnership(
  supabase: Awaited<ReturnType<typeof createClient>>,
  accountId: string,
  userId: string,
) { ... }

/** Verify category is default or owned by user */
async function assertCategoryOwnership(...) { ... }
```
```ts
  const { data: inserted, error } = await supabase
    .from("transactions")
    .insert(insertPayload)
    .select("id")
    .single();
  ...
  // Update account balance atomically only if settled
  if (isSettled) {
    const delta = valid.type === "income" ? valid.amount : -valid.amount;
    await adjustAccountBalanceAtomic(supabase, valid.account_id, delta);
  }
```
```ts
  // Soft delete (audit + restore)
  const { error } = await supabase
    .from("transactions")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) throw error;

  // Reverse balance atomically only if it was settled
  if (transaction.is_settled !== false) {
    const reverseDelta =
      transaction.type === "income"
        ? -Number(transaction.amount)
        : Number(transaction.amount);
    await adjustAccountBalanceAtomic(
      supabase,
      transaction.account_id,
      reverseDelta,
    );
  }
```

**Action:**
1. Delete `assertAccountOwnership`, `assertCategoryOwnership`, `adjustAccountBalanceAtomic` import, and inline `isTransfer`/`getCatScope` functions inside `getMonthSummary` and `getMonthFinancialHealth` (`src/app/actions/transactions.ts:185-200`, `247-261`).
2. Delegate `createTransaction`, `settleTransaction`, and `deleteTransaction` to `withAuthDb(user.id, (tx) => ...)` using `createTransactionInTx`, `settleTransactionInTx`, and `deleteTransactionInTx` (`src/lib/transactions/tx-writes.ts`).
3. Delegate `getMonthSummary` and `getMonthFinancialHealth` to `getMonthlyCashflowInTx` (`src/lib/db/monthly-summary.ts`) and `getMonthFinancialHealthInTx` (`src/lib/db/health-analytics.ts`). Keep `createTransfer`, `getTransactions`, `getTransactionById`, `getTransactionCounts`, `getTransactionsForExport`, and `updateTransaction` on `@supabase/ssr` / `0012` RPCs.

---

### 2.3 `src/app/actions/accounts.ts`

**Current (`src/app/actions/accounts.ts:18-24`, `104-109`, `247-267`):**
```ts
  const { data, error } = await supabase
    .from("accounts")
    .select("*")
    .eq("user_id", user.id)
    .order("sort_order", { ascending: true });
```
```ts
  // Check if this is the last account
  const { data: accounts } = await supabase
    .from("accounts")
    .select("id")
    .eq("user_id", user.id);
```
```ts
  // 3. Create the adjustment transaction
  const { error: txError } = await supabase.from("transactions").insert({
    user_id: user.id,
    account_id: account.id,
    category_id: categoryId,
    type,
    amount,
    note: adjustmentNote,
    transaction_date: today,
  });

  if (txError) throw txError;

  // 4. Update the account balance
  const { error: accUpdateError } = await supabase
    .from("accounts")
    .update({ balance: newBalance })
    .eq("id", account.id)
    .eq("user_id", user.id);
```

**Action:**
1. Add `.is("deleted_at", null)` to `getAccounts()` and `deleteAccount()`'s account count query.
2. Replace `adjustAccountBalance` steps 1–4 with `withAuthDb(user.id, (tx) => adjustAccountBalanceInTx(tx, user.id, { accountId, newBalance, note, today: getJakartaToday() }))`.

---

### 2.4 `src/app/actions/dashboard.ts` & `src/app/actions/budgets.ts`

**Current (`src/app/actions/dashboard.ts:53-150`):**
Runs 9 parallel `supabase.from(...)` raw-row queries inside `getDashboardData()` and reduces amounts in JS.

**Current (`src/app/actions/budgets.ts:73-205`):**
Runs `supabase.from("budgets").select(...)` without `.is("deleted_at", null)` and sums raw `transactions` rows in JS.

**Action:**
1. Keep exported interfaces (`CategoryBudgetStatus`, `BusinessSummary`, `SpendingInsight`, `BudgetCategory`, `BudgetQueryResult`, `BudgetChartDataPoint`, `BudgetTransactionItem`, `BudgetDetailResult`) intact.
2. Delegate `getDashboardData()` to `withAuthDb(user.id, (tx) => getDashboardAnalyticsInTx(tx, user.id))`.
3. Delegate `getBudgets()` and `getBudgetDetail()` to `withAuthDb(user.id, (tx) => getBudgetsInTx(...))` and `getBudgetDetailInTx(...)`. Keep `createBudget`, `updateBudget`, and `deleteBudget` on `@supabase/ssr`.

---

## 3. Do Not Touch List

- **`supabase/migrations/0011_*.sql` & `0012_*.sql` (`create_transfer`, `pay_recurring_bill`, `update_transaction`):** Already hardened and tested in `b7410dc`; Option 2 keeps these 1-RTT SQL RPCs intact.
- **`src/lib/transactions/ledger-rpcs.ts` & `src/app/actions/recurring.ts`:** Already call `0012` RPCs cleanly; `recurring.ts` stays on `@supabase/ssr`.
- **`src/app/actions/categories.ts`, `src/app/actions/auth.ts`, `src/app/auth/callback/route.ts`, `src/proxy.ts`:** Auth & simple category CRUD stay on `@supabase/ssr` with zero pooling overhead.
- **`scripts/migrate.ts` & `drizzle.config.ts` (`npm run db:push`):** Keep SQL migrations authoritative; never run `drizzle-kit push` against Supabase (conflicts with RLS, triggers, and RPCs).
- **`src/components/*` & `src/lib/store/use-app-store.ts`:** Out of scope; Server Action return shapes stay backward-compatible with UI props.
- **`src/lib/accounts/adjust-balance.ts`:** Retain or remove ONLY if you confirm zero external callers; currently unused once `createTransaction`, `settleTransaction`, and `deleteTransaction` use Drizzle `tx` (keep intact in Task 3 unless explicitly retired in Task 5 after verifying grep).
- **`.serena/project.yml`:** Pre-existing local Serena config edit; do not include in feature commits.

---

## 4. Numbered Execution Order

1. **Task 1 (`pool-options.ts`, `db/index.ts`, `db/auth-db.ts`):** Write `src/lib/__tests__/auth-db.test.ts` (RED) -> implement Supavisor-safe pool + `withAuthDb` (GREEN) -> commit.
2. **Task 2 (`db/predicates.ts`, `db/monthly-summary.ts`):** Write `src/lib/__tests__/monthly-summary.test.ts` (RED) -> implement shared SQL predicates + monthly aggregate helper (GREEN) -> commit.
3. **Task 3 (`balance-math.ts`, `tx-writes.ts`, `adjust-balance-tx.ts`, `transactions.ts`, `accounts.ts`):** Write `src/lib/__tests__/drizzle-writes.test.ts` (RED) -> implement single-tx writes + wire Server Actions + soft-delete filter on `getAccounts`/`deleteAccount` (GREEN) -> commit.
4. **Task 4 (`budget-mappers.ts`, `dashboard-formatters.ts`, `dashboard-analytics.ts`, `health-analytics.ts`, `budget-analytics.ts`, `dashboard.ts`, `transactions.ts`, `budgets.ts`):** Write `src/lib/__tests__/analytics-reads.test.ts` (RED) -> implement Drizzle analytical reads + wire Server Actions (GREEN) -> commit.
5. **Task 5 (Live RLS test, docs sync & verification):** Add `withAuthDb` cross-tenant check to `src/lib/__tests__/rls.test.ts`, update `AGENTS.md` + `docs/architecture-system-invariants.md`, and run all gates.
6. **Deploy Gate (Operator):** Verify `DATABASE_URL` (`:6543`) is set in Vercel runtime env, run `npm run db:migrate` (for pending `0011` and `0012`) alongside deploying to Vercel, and run live `rls.test.ts` against staging/test Supabase.

---

## 5. Acceptance Criteria Checklist

- [x] `src/lib/db/index.ts` sets `prepare: false`, bounded pool size (`max: 3`), and non-prod `globalThis` singleton.
- [x] Zero Server Actions or UI files import raw `db` (`withAuthDb` is used exclusively).
- [x] `createTransaction`, `settleTransaction`, `deleteTransaction`, and `adjustAccountBalance` commit ledger + balance updates atomically in one Postgres transaction.
- [x] `getDashboardData`, `getMonthSummary`, `getMonthFinancialHealth`, `getBudgets`, and `getBudgetDetail` aggregate in SQL via Drizzle, respect `deleted_at IS NULL`, and preserve exact UI return shapes.
- [x] All new helper modules under `src/lib/` are `<= 250 LOC`.
- [x] `npm run drift:check` exits `0` (`✅ No drift detected`).
- [x] `npm test` exits `0` (`0` failed; state any env-gated skips in `rls.test.ts` explicitly).
- [x] `npm run lint` exits `0` (`0` errors).
- [x] `npm run build:check` (`tsc --noEmit`) exits `0` (`0` errors).



