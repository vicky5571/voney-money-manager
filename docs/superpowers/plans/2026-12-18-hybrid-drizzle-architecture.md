# Hybrid Drizzle ORM Architecture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the Hybrid Drizzle ORM architecture so remaining 2-step financial writes (`createTransaction`, `settleTransaction`, `deleteTransaction`, `adjustAccountBalance`) run as single ACID transactions and heavy analytical reads (`getDashboardData`, `getMonthSummary`, `getMonthFinancialHealth`, `getBudgets`, `getBudgetDetail`) use typed SQL aggregations inside RLS-enforced Drizzle transactions, while keeping auth, simple CRUD, and `0011`/`0012` RPCs on `@supabase/ssr`.

**Architecture:** Fix `src/lib/db/index.ts` for Supabase Supavisor transaction pooling (`port 6543`, `prepare: false`, `max: 3`, HMR singleton) and wrap every Drizzle call in `withAuthDb(userId, tx => ...)` (`src/lib/db/auth-db.ts`) executing `SELECT set_config('role', 'authenticated', true), set_config('request.jwt.claim.sub', ...), set_config('request.jwt.claims', ...)` inside `db.transaction(...)`. Extract shared SQL predicates (`src/lib/db/predicates.ts`) and monthly cashflow aggregation (`src/lib/db/monthly-summary.ts`), then migrate the targeted writes and reads incrementally with unit + live RLS tests.

**Tech Stack:** Next.js 16.3.1, React 19.2.8, TypeScript strict mode, Drizzle ORM `^0.45.2`, `postgres ^3.4.9`, `@supabase/ssr`, Node.js native test runner via `tsx --test`.

**Spec:** [2026-12-18-hybrid-drizzle-design.md](../specs/2026-12-18-hybrid-drizzle-design.md)
**ADR:** [0002-hybrid-drizzle-architecture.md](../../adr/0002-hybrid-drizzle-architecture.md)

## Global Constraints

- Follow `AGENTS.md`: strict TypeScript (no `any`), `@/` import aliases, `node:test` (`describe`/`it`) + `node:assert/strict` under `src/lib/__tests__/`, `Asia/Jakarta` date helpers from `@/lib/utils`, `toCents`/`fromCents`/`sumAmounts` for monetary arithmetic, soft-delete filtering (`deletedAt IS NULL`), and coordinator files kept lean (`< ~250` lines for extracted helpers).
- Server Actions must NEVER import raw `db` from `@/lib/db`; use `withAuthDb(user.id, ...)` exclusively.
- Never run `drizzle-kit push` (`npm run db:push`); SQL migrations under `supabase/migrations/` remain authoritative.
- Production deployment prerequisite: `DATABASE_URL` (Supavisor `:6543`) must be set on Vercel, and pending migrations `0011`/`0012` must run via `npm run db:migrate`.

---

### Task 1: Supavisor-Safe Pool & `withAuthDb` RLS Transaction Wrapper

**Files:**
- Modify: `src/lib/db/index.ts`
- Create: `src/lib/db/auth-db.ts`
- Test: `src/lib/__tests__/auth-db.test.ts`

**Interfaces:**
- Produces in `src/lib/db/index.ts`: `createPostgresClientOptions()`, `db` (`PostgresJsDatabase<typeof schema>`).
- Produces in `src/lib/db/auth-db.ts`: `AuthDbTx`, `buildAuthClaimsPayload(userId: string)`, `executeWithAuthDb<T>(runner, userId, fn)`, `withAuthDb<T>(userId: string, fn: (tx: AuthDbTx) => Promise<T>): Promise<T>`.

- [x] **Step 1: Write the failing unit tests**

Create `src/lib/__tests__/auth-db.test.ts`:

```typescript
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildAuthClaimsPayload,
  executeWithAuthDb,
} from "@/lib/db/auth-db";
import { createPostgresClientOptions } from "@/lib/db/pool-options";

describe("createPostgresClientOptions", () => {
  it("disables prepared statements and bounds pool settings for Supavisor port 6543", () => {
    const opts = createPostgresClientOptions();
    assert.equal(opts.prepare, false);
    assert.equal(opts.max, 3);
    assert.equal(opts.idle_timeout, 20);
    assert.equal(opts.connect_timeout, 15);
  });
});

describe("executeWithAuthDb", () => {
  it("rejects empty or non-UUID userId before starting a transaction", async () => {
    let txStarted = false;
    const runner = {
      async transaction<T>(cb: (tx: { execute: (q: unknown) => Promise<unknown> }) => Promise<T>): Promise<T> {
        txStarted = true;
        return cb({ execute: async () => [] });
      },
    };

    await assert.rejects(
      () => executeWithAuthDb(runner, "", async () => "ok"),
      /Not authenticated/,
    );
    await assert.rejects(
      () => executeWithAuthDb(runner, "not-a-uuid", async () => "ok"),
      /Not authenticated/,
    );
    assert.equal(txStarted, false);
  });

  it("sets transaction-local role and JWT claims before running callback", async () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const events: string[] = [];

    const runner = {
      async transaction<T>(cb: (tx: { execute: (q: unknown) => Promise<unknown> }) => Promise<T>): Promise<T> {
        events.push("begin");
        const result = await cb({
          execute: async () => {
            events.push("set_rls_context");
            return [];
          },
        });
        events.push("commit");
        return result;
      },
    };

    const output = await executeWithAuthDb(runner, userId, async () => {
      events.push("callback");
      return 42;
    });

    assert.equal(output, 42);
    assert.deepEqual(events, ["begin", "set_rls_context", "callback", "commit"]);
    assert.equal(
      buildAuthClaimsPayload(userId),
      JSON.stringify({ sub: userId, role: "authenticated" }),
    );
  });

  it("propagates callback errors without swallowing them", async () => {
    const userId = "11111111-2222-4333-8444-555555555555";
    const runner = {
      async transaction<T>(cb: (tx: { execute: (q: unknown) => Promise<unknown> }) => Promise<T>): Promise<T> {
        return cb({ execute: async () => [] });
      },
    };

    await assert.rejects(
      () =>
        executeWithAuthDb(runner, userId, async () => {
          throw new Error("DB constraint failed");
        }),
      /DB constraint failed/,
    );
  });
});
```

- [x] **Step 2: Run test to verify it fails (RED)**

Run: `npm test -- src/lib/__tests__/auth-db.test.ts`
Expected: FAIL with `Cannot find module '@/lib/db/auth-db'`.

- [x] **Step 3: Implement `pool-options.ts`, `src/lib/db/index.ts`, and `src/lib/db/auth-db.ts`**

Create `src/lib/db/pool-options.ts` (pure config helper so tests do not require `DATABASE_URL` at module import time):

```typescript
export function createPostgresClientOptions() {
  return {
    prepare: false as const,
    max: 3,
    idle_timeout: 20,
    connect_timeout: 15,
  };
}
```

Update `src/lib/db/index.ts`:

```typescript
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";
import { createPostgresClientOptions } from "./pool-options";

const globalForDb = globalThis as unknown as {
  voneyPgClient?: ReturnType<typeof postgres>;
};

function createPgClient() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL environment variable is not set");
  }
  return postgres(connectionString, createPostgresClientOptions());
}

const client = globalForDb.voneyPgClient ?? createPgClient();

if (process.env.NODE_ENV !== "production") {
  globalForDb.voneyPgClient = client;
}

/**
 * Drizzle ORM database instance configured with full schema and Supavisor-safe pooling.
 * Server Actions must use `withAuthDb` from `@/lib/db/auth-db` instead of calling `db` directly.
 */
export const db = drizzle(client, { schema });

export * from "./schema";
```

Create `src/lib/db/auth-db.ts`:

```typescript
import { sql } from "drizzle-orm";
import { db } from "./index";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AuthDbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface ExecutableTransaction {
  execute(query: unknown): Promise<unknown>;
}

export interface TransactionRunner<TTx extends ExecutableTransaction> {
  transaction<T>(cb: (tx: TTx) => Promise<T>): Promise<T>;
}

export function buildAuthClaimsPayload(userId: string): string {
  return JSON.stringify({ sub: userId, role: "authenticated" });
}

export async function executeWithAuthDb<TTx extends ExecutableTransaction, T>(
  runner: TransactionRunner<TTx>,
  userId: string,
  fn: (tx: TTx) => Promise<T>,
): Promise<T> {
  if (!userId || !UUID_RE.test(userId)) {
    throw new Error("Not authenticated");
  }

  const claimsJson = buildAuthClaimsPayload(userId);

  return runner.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT
        set_config('role', 'authenticated', true),
        set_config('request.jwt.claim.sub', ${userId}, true),
        set_config('request.jwt.claims', ${claimsJson}, true)`,
    );
    return fn(tx);
  });
}

/**
 * Executes `fn` inside a Drizzle transaction scoped to `authenticated` + `auth.uid() = userId`
 * so PostgreSQL Row-Level Security remains enforced over pooled connections.
 */
export async function withAuthDb<T>(
  userId: string,
  fn: (tx: AuthDbTx) => Promise<T>,
): Promise<T> {
  return executeWithAuthDb(db, userId, fn);
}
```

- [x] **Step 4: Run test to verify it passes (GREEN)**

Run: `npm test -- src/lib/__tests__/auth-db.test.ts`
Expected: PASS (`4/4` tests).

- [x] **Step 5: Commit**

```bash
git add src/lib/db/pool-options.ts src/lib/db/index.ts src/lib/db/auth-db.ts src/lib/__tests__/auth-db.test.ts
git commit -m "feat(db): configure Supavisor-safe Drizzle pool and withAuthDb RLS wrapper"
```

---

### Task 2: Shared SQL Predicates & Monthly Summary Aggregate Helper

**Files:**
- Create: `src/lib/db/predicates.ts`
- Create: `src/lib/db/monthly-summary.ts`
- Test: `src/lib/__tests__/monthly-summary.test.ts`

**Interfaces:**
- Produces in `src/lib/db/predicates.ts`: `notTransferSql` (SQL expression excluding `'Transfer'` categories and `'Transfer to%'` / `'Transfer from%'` notes), `isCategoryAccessible(userId: string)`, `isTransferRecord(t)`.
- Produces in `src/lib/db/monthly-summary.ts`: `MonthlyCashflowSummary` (`personalIncome`, `personalExpense`, `businessRevenue`, `businessExpenses`, `businessNetProfit`, `businessProfitMargin`, `businessTransactionCount`, `hasBusinessActivity`, `effectiveIncome`, `categoryBreakdown`), `computeMonthlyCashflowFromBuckets(rows)`, `getMonthlyCashflowInTx(tx, userId, startDate, endDate)`.

- [x] **Step 1: Write the failing unit tests**

Create `src/lib/__tests__/monthly-summary.test.ts`:

```typescript
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeMonthlyCashflowFromBuckets,
  type MonthlyCategoryBucket,
} from "@/lib/db/monthly-summary";
import { isTransferRecord } from "@/lib/db/predicates";

describe("isTransferRecord", () => {
  it("detects transfers by category name or Transfer to/from note prefix", () => {
    assert.equal(isTransferRecord({ note: "Coffee", categories: { name: "Transfer" } }), true);
    assert.equal(isTransferRecord({ note: "Transfer to BCA", categories: { name: "Other" } }), true);
    assert.equal(isTransferRecord({ note: "Transfer from Cash", categories: null }), true);
    assert.equal(isTransferRecord({ note: "Lunch", categories: { name: "Food" } }), false);
  });
});

describe("computeMonthlyCashflowFromBuckets", () => {
  it("rolls positive business net profit into effectiveIncome and isolates personal expense breakdown", () => {
    const buckets: MonthlyCategoryBucket[] = [
      {
        categoryId: "c1",
        categoryName: "Salary",
        categoryIcon: "Banknote",
        categoryColor: "#22C55E",
        scope: "personal",
        type: "income",
        totalAmount: "5000000.00",
        txCount: 1,
      },
      {
        categoryId: "c2",
        categoryName: "Food",
        categoryIcon: "UtensilsCrossed",
        categoryColor: "#EF4444",
        scope: "personal",
        type: "expense",
        totalAmount: "1500000.50",
        txCount: 4,
      },
      {
        categoryId: "c3",
        categoryName: "Shopping",
        categoryIcon: "ShoppingBag",
        categoryColor: "#EC4899",
        scope: "personal",
        type: "expense",
        totalAmount: "500000.50",
        txCount: 2,
      },
      {
        categoryId: "c4",
        categoryName: "Client Project",
        categoryIcon: "Briefcase",
        categoryColor: "#6366F1",
        scope: "business",
        type: "income",
        totalAmount: "3000000.00",
        txCount: 2,
      },
      {
        categoryId: "c5",
        categoryName: "Business Expense",
        categoryIcon: "Receipt",
        categoryColor: "#8B5CF6",
        scope: "business",
        type: "expense",
        totalAmount: "1000000.00",
        txCount: 1,
      },
    ];

    const summary = computeMonthlyCashflowFromBuckets(buckets);

    assert.equal(summary.personalIncome, 5000000);
    assert.equal(summary.personalExpense, 2000001);
    assert.equal(summary.businessRevenue, 3000000);
    assert.equal(summary.businessExpenses, 1000000);
    assert.equal(summary.businessNetProfit, 2000000);
    assert.equal(summary.businessProfitMargin, 67);
    assert.equal(summary.businessTransactionCount, 3);
    assert.equal(summary.hasBusinessActivity, true);
    assert.equal(summary.effectiveIncome, 7000000);
    assert.equal(summary.net, 4999999);
    assert.equal(summary.sortedCategories[0].name, "Food");
    assert.equal(summary.sortedCategories[0].amount, 1500000.5);
  });

  it("does not subtract negative business net profit from personal income", () => {
    const summary = computeMonthlyCashflowFromBuckets([
      {
        categoryId: "c1",
        categoryName: "Salary",
        categoryIcon: "Banknote",
        categoryColor: "#22C55E",
        scope: "personal",
        type: "income",
        totalAmount: "1000000.00",
        txCount: 1,
      },
      {
        categoryId: "c4",
        categoryName: "Business Expense",
        categoryIcon: "Receipt",
        categoryColor: "#8B5CF6",
        scope: "business",
        type: "expense",
        totalAmount: "400000.00",
        txCount: 1,
      },
    ]);

    assert.equal(summary.businessNetProfit, -400000);
    assert.equal(summary.effectiveIncome, 1000000);
  });
});
```

- [x] **Step 2: Run test to verify it fails (RED)**

Run: `npm test -- src/lib/__tests__/monthly-summary.test.ts`
Expected: FAIL with `Cannot find module '@/lib/db/monthly-summary'`.

- [x] **Step 3: Implement `src/lib/db/predicates.ts` and `src/lib/db/monthly-summary.ts`**

Create `src/lib/db/predicates.ts`:

```typescript
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { categories, transactions } from "./schema";

/**
 * SQL predicate excluding transfer transactions (matches `'Transfer'` category
 * or `'Transfer to%'` / `'Transfer from%'` note prefixes).
 */
export const notTransferSql = sql`NOT (
  LOWER(COALESCE(${categories.name}, '')) = 'transfer'
  OR COALESCE(${transactions.note}, '') LIKE 'Transfer to%'
  OR COALESCE(${transactions.note}, '') LIKE 'Transfer from%'
)`;

export function isCategoryAccessible(userId: string) {
  return or(
    isNull(categories.userId),
    eq(categories.userId, userId),
    eq(categories.isDefault, true),
  );
}

export function isTransferRecord(t: {
  note?: string | null;
  categories?: unknown;
}): boolean {
  const cat = Array.isArray(t.categories) ? t.categories[0] : t.categories;
  const catName = (cat as { name?: string } | null)?.name?.toLowerCase();
  return (
    catName === "transfer" ||
    (typeof t.note === "string" &&
      (t.note.startsWith("Transfer to") || t.note.startsWith("Transfer from")))
  );
}

export function activeUserTxWhere(userId: string) {
  return and(eq(transactions.userId, userId), isNull(transactions.deletedAt));
}
```

Create `src/lib/db/monthly-summary.ts`:

```typescript
import { and, eq, gte, isNull, lte, sql } from "drizzle-orm";
import type { AuthDbTx } from "./auth-db";
import { notTransferSql } from "./predicates";
import { categories, transactions } from "./schema";
import { fromCents, toCents } from "@/lib/utils";

export interface MonthlyCategoryBucket {
  categoryId: string;
  categoryName: string;
  categoryIcon: string;
  categoryColor: string;
  scope: string;
  type: string;
  totalAmount: string;
  txCount: number;
}

export interface SortedExpenseCategory {
  name: string;
  icon: string;
  color: string;
  amount: number;
}

export interface MonthlyCashflowSummary {
  personalIncome: number;
  personalExpense: number;
  businessRevenue: number;
  businessExpenses: number;
  businessNetProfit: number;
  businessProfitMargin: number;
  businessTransactionCount: number;
  hasBusinessActivity: boolean;
  effectiveIncome: number;
  net: number;
  sortedCategories: SortedExpenseCategory[];
}

export function computeMonthlyCashflowFromBuckets(
  buckets: MonthlyCategoryBucket[],
): MonthlyCashflowSummary {
  let personalIncomeCents = 0;
  let personalExpenseCents = 0;
  let businessRevCents = 0;
  let businessExpCents = 0;
  let businessTxCount = 0;

  const expenseByCategory = new Map<
    string,
    { name: string; icon: string; color: string; cents: number }
  >();

  for (const row of buckets) {
    const cents = toCents(row.totalAmount);
    const isBusiness = row.scope === "business";

    if (isBusiness) {
      businessTxCount += Number(row.txCount);
      if (row.type === "income") businessRevCents += cents;
      else if (row.type === "expense") businessExpCents += cents;
      continue;
    }

    if (row.type === "income") {
      personalIncomeCents += cents;
    } else if (row.type === "expense") {
      personalExpenseCents += cents;
      const existing = expenseByCategory.get(row.categoryId);
      if (existing) {
        existing.cents += cents;
      } else {
        expenseByCategory.set(row.categoryId, {
          name: row.categoryName || "Other",
          icon: row.categoryIcon || "Package",
          color: row.categoryColor || "#10B981",
          cents,
        });
      }
    }
  }

  const businessNetProfitCents = businessRevCents - businessExpCents;
  const effectiveBusinessProfitCents =
    businessNetProfitCents > 0 ? businessNetProfitCents : 0;
  const effectiveIncomeCents = personalIncomeCents + effectiveBusinessProfitCents;

  const personalIncome = Number(fromCents(personalIncomeCents));
  const personalExpense = Number(fromCents(personalExpenseCents));
  const businessRevenue = Number(fromCents(businessRevCents));
  const businessExpenses = Number(fromCents(businessExpCents));
  const businessNetProfit = Number(fromCents(businessNetProfitCents));
  const effectiveIncome = Number(fromCents(effectiveIncomeCents));
  const net = Number(fromCents(effectiveIncomeCents - personalExpenseCents));

  const businessProfitMargin =
    businessRevenue > 0
      ? Math.round(((businessRevenue - businessExpenses) / businessRevenue) * 100)
      : 0;

  const sortedCategories = Array.from(expenseByCategory.values())
    .map((c) => ({
      name: c.name,
      icon: c.icon,
      color: c.color,
      amount: Number(fromCents(c.cents)),
    }))
    .sort((a, b) => b.amount - a.amount);

  return {
    personalIncome,
    personalExpense,
    businessRevenue,
    businessExpenses,
    businessNetProfit,
    businessProfitMargin,
    businessTransactionCount: businessTxCount,
    hasBusinessActivity:
      businessTxCount > 0 || businessRevenue > 0 || businessExpenses > 0,
    effectiveIncome,
    net,
    sortedCategories,
  };
}

export async function getMonthlyCashflowInTx(
  tx: AuthDbTx,
  userId: string,
  startDate: string,
  endDate: string,
): Promise<MonthlyCashflowSummary> {
  const rows = await tx
    .select({
      categoryId: transactions.categoryId,
      categoryName: categories.name,
      categoryIcon: categories.icon,
      categoryColor: categories.color,
      scope: categories.scope,
      type: transactions.type,
      totalAmount: sql<string>`COALESCE(SUM(${transactions.amount}), 0)::text`,
      txCount: sql<number>`COUNT(*)::int`,
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .where(
      and(
        eq(transactions.userId, userId),
        isNull(transactions.deletedAt),
        gte(transactions.transactionDate, startDate),
        lte(transactions.transactionDate, endDate),
        notTransferSql,
      ),
    )
    .groupBy(
      transactions.categoryId,
      categories.name,
      categories.icon,
      categories.color,
      categories.scope,
      transactions.type,
    );

  return computeMonthlyCashflowFromBuckets(rows);
}
```

- [x] **Step 4: Run test to verify it passes (GREEN)**

Run: `npm test -- src/lib/__tests__/monthly-summary.test.ts`
Expected: PASS (`3/3` tests).

- [x] **Step 5: Commit**

```bash
git add src/lib/db/predicates.ts src/lib/db/monthly-summary.ts src/lib/__tests__/monthly-summary.test.ts
git commit -m "feat(db): add shared SQL transfer predicates and monthly cashflow aggregate helper"
```

---

### Task 3: Atomic Drizzle Mutations (`createTransaction`, `settleTransaction`, `deleteTransaction`, `adjustAccountBalance`)

**Files:**
- Create: `src/lib/transactions/balance-math.ts` (`<= 60` LOC)
- Create: `src/lib/transactions/tx-writes.ts` (`<= 210` LOC)
- Create: `src/lib/accounts/adjust-balance-tx.ts` (`<= 110` LOC)
- Modify: `src/app/actions/transactions.ts`
- Modify: `src/app/actions/accounts.ts`
- Test: `src/lib/__tests__/drizzle-writes.test.ts`

**Interfaces:**
- Produces in `src/lib/transactions/tx-writes.ts`:
  - `createTransactionInTx(tx: AuthDbTx, userId: string, input: CreateTransactionInput): Promise<{ success: true; id: string }>`
  - `settleTransactionInTx(tx: AuthDbTx, userId: string, id: string): Promise<{ success: true }>`
  - `deleteTransactionInTx(tx: AuthDbTx, userId: string, id: string): Promise<{ deleted: boolean }>`
- Produces in `src/lib/accounts/adjust-balance-tx.ts`:
  - `adjustAccountBalanceInTx(tx: AuthDbTx, userId: string, input: { accountId: string; newBalance: number; note?: string; today: string }): Promise<{ adjusted: boolean; difference: number; newBalance: number }>`
- Produces in `src/lib/transactions/balance-math.ts`:
  - `computeSignedBalanceDelta(type: "income" | "expense", amount: string | number): string`
  - `computeBalanceAdjustment(currentBalance: string | number, newBalance: number)`

- [x] **Step 1: Write the failing unit tests**

Create `src/lib/__tests__/drizzle-writes.test.ts`:

```typescript
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeBalanceAdjustment,
  computeSignedBalanceDelta,
} from "@/lib/transactions/balance-math";

describe("computeSignedBalanceDelta", () => {
  it("normalizes decimal string and numeric amounts via cents", () => {
    assert.equal(computeSignedBalanceDelta("income", "12500.50"), "12500.50");
    assert.equal(computeSignedBalanceDelta("expense", "12500.50"), "-12500.50");
    assert.equal(computeSignedBalanceDelta("income", 100.1 + 200.2), "300.30");
  });

  it("rejects non-positive or non-finite transaction amounts", () => {
    assert.throws(
      () => computeSignedBalanceDelta("expense", 0),
      /Amount must be greater than 0/,
    );
    assert.throws(
      () => computeSignedBalanceDelta("income", Number.NaN),
      /Invalid amount/,
    );
  });
});

describe("computeBalanceAdjustment", () => {
  it("computes exact cents difference without float drift", () => {
    const res = computeBalanceAdjustment("100000.10", 125000.3);
    assert.equal(res.changed, true);
    assert.equal(res.type, "income");
    assert.equal(res.difference, 25000.2);
    assert.equal(res.absAmountDecimal, "25000.20");
    assert.equal(res.targetBalanceDecimal, "125000.30");
  });

  it("returns changed=false when target matches current balance in cents", () => {
    const res = computeBalanceAdjustment("50000.00", 50000);
    assert.equal(res.changed, false);
    assert.equal(res.difference, 0);
  });

  it("marks negative diff as expense", () => {
    const res = computeBalanceAdjustment("50000.00", 35000.25);
    assert.equal(res.changed, true);
    assert.equal(res.type, "expense");
    assert.equal(res.difference, -14999.75);
    assert.equal(res.absAmountDecimal, "14999.75");
  });
});
```

- [x] **Step 2: Run test to verify it fails (RED)**

Run: `npm test -- src/lib/__tests__/drizzle-writes.test.ts`
Expected: FAIL with `Cannot find module '@/lib/transactions/balance-math'`.

- [x] **Step 3: Implement `balance-math.ts`, `tx-writes.ts`, `adjust-balance-tx.ts`, and wire `transactions.ts` & `accounts.ts`**

Create `src/lib/transactions/balance-math.ts`:

```typescript
import { fromCents, toCents } from "@/lib/utils";

export function computeSignedBalanceDelta(
  type: "income" | "expense",
  amount: string | number,
): string {
  const num = typeof amount === "number" ? amount : Number(amount);
  if (!Number.isFinite(num)) {
    throw new Error("Invalid amount");
  }
  const cents = toCents(num);
  if (cents <= 0) {
    throw new Error("Amount must be greater than 0");
  }
  return fromCents(type === "income" ? cents : -cents);
}

export function computeBalanceAdjustment(
  currentBalance: string | number,
  newBalance: number,
): {
  changed: boolean;
  type: "income" | "expense";
  difference: number;
  absAmountDecimal: string;
  targetBalanceDecimal: string;
} {
  if (!Number.isFinite(newBalance) || newBalance < 0 || newBalance > 1e12) {
    throw new Error("Please enter a valid balance");
  }
  const currentCents = toCents(currentBalance);
  const targetCents = toCents(newBalance);
  const diffCents = targetCents - currentCents;

  if (diffCents === 0) {
    return {
      changed: false,
      type: "income",
      difference: 0,
      absAmountDecimal: "0.00",
      targetBalanceDecimal: fromCents(targetCents),
    };
  }

  return {
    changed: true,
    type: diffCents > 0 ? "income" : "expense",
    difference: Number(fromCents(diffCents)),
    absAmountDecimal: fromCents(Math.abs(diffCents)),
    targetBalanceDecimal: fromCents(targetCents),
  };
}
```

Create `src/lib/transactions/tx-writes.ts`:

```typescript
import { and, eq, isNull, sql } from "drizzle-orm";
import type { AuthDbTx } from "@/lib/db/auth-db";
import { isCategoryAccessible } from "@/lib/db/predicates";
import { accounts, categories, transactions } from "@/lib/db/schema";
import { fromCents, toCents } from "@/lib/utils";
import type { CreateTransactionInput } from "@/lib/validations/transaction";
import { computeSignedBalanceDelta } from "./balance-math";

export async function createTransactionInTx(
  tx: AuthDbTx,
  userId: string,
  valid: CreateTransactionInput,
): Promise<{ success: true; id: string }> {
  const isSettled = valid.is_settled ?? true;

  const accountQuery = tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(
      and(
        eq(accounts.id, valid.account_id),
        eq(accounts.userId, userId),
        isNull(accounts.deletedAt),
      ),
    );
  const [account] = isSettled ? await accountQuery.for("update") : await accountQuery;

  if (!account) {
    throw new Error("Account not found or access denied");
  }

  const [category] = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.id, valid.category_id), isCategoryAccessible(userId)))
    .limit(1);

  if (!category) {
    throw new Error("Category not found or access denied");
  }

  const amountDecimal = fromCents(toCents(valid.amount));
  const insertValues = {
    ...(valid.id ? { id: valid.id } : {}),
    userId,
    type: valid.type,
    amount: amountDecimal,
    categoryId: valid.category_id,
    accountId: valid.account_id,
    transactionDate: valid.transaction_date,
    note: valid.note || null,
    isSettled,
  };

  let insertedId: string | undefined;

  if (valid.id) {
    const inserted = await tx
      .insert(transactions)
      .values(insertValues)
      .onConflictDoNothing({ target: transactions.id })
      .returning({ id: transactions.id });

    if (inserted.length === 0) {
      const [existing] = await tx
        .select({ id: transactions.id })
        .from(transactions)
        .where(and(eq(transactions.id, valid.id), eq(transactions.userId, userId)))
        .limit(1);

      if (!existing) {
        throw new Error("Transaction ID conflict or access denied");
      }
      return { success: true, id: existing.id };
    }
    insertedId = inserted[0].id;
  } else {
    const [inserted] = await tx
      .insert(transactions)
      .values(insertValues)
      .returning({ id: transactions.id });
    insertedId = inserted?.id;
  }

  if (!insertedId) {
    throw new Error("Failed to create transaction");
  }

  if (isSettled) {
    const delta = computeSignedBalanceDelta(valid.type, amountDecimal);
    const updated = await tx
      .update(accounts)
      .set({ balance: sql`${accounts.balance} + ${delta}::numeric` })
      .where(
        and(
          eq(accounts.id, valid.account_id),
          eq(accounts.userId, userId),
          isNull(accounts.deletedAt),
        ),
      )
      .returning({ id: accounts.id });

    if (updated.length === 0) {
      throw new Error("Account not found or access denied");
    }
  }

  return { success: true, id: insertedId };
}

export async function settleTransactionInTx(
  tx: AuthDbTx,
  userId: string,
  id: string,
): Promise<{ success: true }> {
  const [transaction] = await tx
    .select({
      id: transactions.id,
      type: transactions.type,
      amount: transactions.amount,
      accountId: transactions.accountId,
      isSettled: transactions.isSettled,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.id, id),
        eq(transactions.userId, userId),
        isNull(transactions.deletedAt),
      ),
    )
    .for("update");

  if (!transaction) {
    throw new Error("Transaction not found");
  }
  if (transaction.isSettled) {
    return { success: true };
  }

  await tx
    .update(transactions)
    .set({ isSettled: true, updatedAt: new Date() })
    .where(and(eq(transactions.id, id), eq(transactions.userId, userId)));

  const delta = computeSignedBalanceDelta(
    transaction.type as "income" | "expense",
    transaction.amount,
  );
  const updated = await tx
    .update(accounts)
    .set({ balance: sql`${accounts.balance} + ${delta}::numeric` })
    .where(
      and(
        eq(accounts.id, transaction.accountId),
        eq(accounts.userId, userId),
        isNull(accounts.deletedAt),
      ),
    )
    .returning({ id: accounts.id });

  if (updated.length === 0) {
    throw new Error("Account not found or access denied");
  }

  return { success: true };
}

export async function deleteTransactionInTx(
  tx: AuthDbTx,
  userId: string,
  id: string,
): Promise<{ deleted: boolean }> {
  const [transaction] = await tx
    .select({
      type: transactions.type,
      amount: transactions.amount,
      accountId: transactions.accountId,
      isSettled: transactions.isSettled,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.id, id),
        eq(transactions.userId, userId),
        isNull(transactions.deletedAt),
      ),
    )
    .for("update");

  if (!transaction) {
    return { deleted: false };
  }

  await tx
    .update(transactions)
    .set({ deletedAt: new Date() })
    .where(and(eq(transactions.id, id), eq(transactions.userId, userId)));

  if (transaction.isSettled !== false) {
    const reverseType = transaction.type === "income" ? "expense" : "income";
    const reverseDelta = computeSignedBalanceDelta(reverseType, transaction.amount);
    const updated = await tx
      .update(accounts)
      .set({ balance: sql`${accounts.balance} + ${reverseDelta}::numeric` })
      .where(
        and(
          eq(accounts.id, transaction.accountId),
          eq(accounts.userId, userId),
          isNull(accounts.deletedAt),
        ),
      )
      .returning({ id: accounts.id });

    if (updated.length === 0) {
      throw new Error("Account not found or access denied");
    }
  }

  return { deleted: true };
}
```

Create `src/lib/accounts/adjust-balance-tx.ts`:

```typescript
import { and, eq, ilike, isNull } from "drizzle-orm";
import type { AuthDbTx } from "@/lib/db/auth-db";
import { isCategoryAccessible } from "@/lib/db/predicates";
import { accounts, categories, transactions } from "@/lib/db/schema";
import { computeBalanceAdjustment } from "@/lib/transactions/balance-math";

export async function adjustAccountBalanceInTx(
  tx: AuthDbTx,
  userId: string,
  input: { accountId: string; newBalance: number; note?: string; today: string },
): Promise<{ adjusted: boolean; difference: number; newBalance: number }> {
  const [account] = await tx
    .select({ id: accounts.id, balance: accounts.balance })
    .from(accounts)
    .where(
      and(
        eq(accounts.id, input.accountId),
        eq(accounts.userId, userId),
        isNull(accounts.deletedAt),
      ),
    )
    .for("update");

  if (!account) {
    throw new Error("Account not found");
  }

  const adj = computeBalanceAdjustment(account.balance, input.newBalance);
  if (!adj.changed) {
    return { adjusted: false, difference: 0, newBalance: input.newBalance };
  }

  let [existingCat] = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        isCategoryAccessible(userId),
        eq(categories.type, adj.type),
        ilike(categories.name, "%Adjustment%"),
      ),
    )
    .limit(1);

  if (!existingCat) {
    const [createdCat] = await tx
      .insert(categories)
      .values({
        userId,
        name: "Balance Adjustment",
        icon: "SlidersHorizontal",
        color: "#64748B",
        type: adj.type,
        isDefault: false,
        sortOrder: 99,
      })
      .returning({ id: categories.id });
    existingCat = createdCat;
  }

  if (!existingCat) {
    const fallbackName = adj.type === "expense" ? "Other" : "Other Income";
    const [fallbackCat] = await tx
      .select({ id: categories.id })
      .from(categories)
      .where(
        and(
          isCategoryAccessible(userId),
          eq(categories.type, adj.type),
          ilike(categories.name, fallbackName),
        ),
      )
      .limit(1);
    existingCat = fallbackCat;
  }

  if (!existingCat) {
    throw new Error("Failed to resolve category for adjustment");
  }

  const adjustmentNote =
    input.note?.trim() ||
    `Balance adjustment (${adj.difference > 0 ? "+" : "-"}${adj.absAmountDecimal})`;

  await tx.insert(transactions).values({
    userId,
    accountId: account.id,
    categoryId: existingCat.id,
    type: adj.type,
    amount: adj.absAmountDecimal,
    note: adjustmentNote,
    transactionDate: input.today,
  });

  await tx
    .update(accounts)
    .set({ balance: adj.targetBalanceDecimal })
    .where(and(eq(accounts.id, account.id), eq(accounts.userId, userId)));

  return {
    adjusted: true,
    difference: adj.difference,
    newBalance: input.newBalance,
  };
}
```

Update `src/app/actions/transactions.ts` (add `withAuthDb` and `tx-writes` imports, remove unused `assertAccountOwnership`, `assertCategoryOwnership`, and `adjustAccountBalanceAtomic` imports/helpers, and replace `createTransaction`, `settleTransaction`, and `deleteTransaction` bodies):

```typescript
import { withAuthDb } from "@/lib/db/auth-db";
import {
  createTransactionInTx,
  deleteTransactionInTx,
  settleTransactionInTx,
} from "@/lib/transactions/tx-writes";
```

```typescript
export async function createTransaction(formData: {
  id?: string;
  type: "income" | "expense";
  amount: number;
  category_id: string;
  account_id: string;
  transaction_date: string;
  note?: string;
  is_settled?: boolean;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const parsed = createTransactionSchema.safeParse(formData);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message || "Invalid input");
  }

  const result = await withAuthDb(user.id, (tx) =>
    createTransactionInTx(tx, user.id, parsed.data),
  );

  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/accounts");

  return result;
}

export async function settleTransaction(id: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const result = await withAuthDb(user.id, (tx) =>
    settleTransactionInTx(tx, user.id, id),
  );

  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/accounts");

  return result;
}

export async function deleteTransaction(id: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  await withAuthDb(user.id, (tx) => deleteTransactionInTx(tx, user.id, id));

  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/accounts");
}
```

Update `src/app/actions/accounts.ts`:
- Add `.is("deleted_at", null)` to `getAccounts()` and `deleteAccount()`'s account count query.
- Replace `adjustAccountBalance` with:

```typescript
import { withAuthDb } from "@/lib/db/auth-db";
import { adjustAccountBalanceInTx } from "@/lib/accounts/adjust-balance-tx";
```

```typescript
export async function adjustAccountBalance(
  accountId: string,
  newBalance: number,
  note?: string,
) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  if (!Number.isFinite(newBalance) || newBalance < 0 || newBalance > 1e12) {
    throw new Error("Please enter a valid balance");
  }

  const result = await withAuthDb(user.id, (tx) =>
    adjustAccountBalanceInTx(tx, user.id, {
      accountId,
      newBalance,
      note,
      today: getJakartaToday(),
    }),
  );

  if (result.adjusted) {
    revalidatePath("/accounts");
    revalidatePath("/transactions");
    revalidatePath("/");
  }

  return result;
}
```

- [x] **Step 4: Run test to verify it passes (GREEN)**

Run: `npm test -- src/lib/__tests__/drizzle-writes.test.ts`
Expected: PASS (`5/5` tests).

- [x] **Step 5: Commit**

```bash
git add src/lib/transactions/balance-math.ts src/lib/transactions/tx-writes.ts src/lib/accounts/adjust-balance-tx.ts src/app/actions/transactions.ts src/app/actions/accounts.ts src/lib/__tests__/drizzle-writes.test.ts
git commit -m "feat(transactions,accounts): execute create/settle/delete/adjust atomically via Drizzle withAuthDb"
```

---

### Task 4: Analytical Drizzle Reads (`getDashboardData`, `getMonthSummary`, `getMonthFinancialHealth`, `getBudgets`, `getBudgetDetail`)

**Files:**
- Create: `src/lib/db/budget-mappers.ts` (`<= 125` LOC)
- Create: `src/lib/db/dashboard-formatters.ts` (`<= 140` LOC)
- Create: `src/lib/db/dashboard-analytics.ts` (`<= 210` LOC)
- Create: `src/lib/db/health-analytics.ts` (`<= 60` LOC)
- Create: `src/lib/db/budget-analytics.ts` (`<= 195` LOC)
- Modify: `src/app/actions/dashboard.ts`
- Modify: `src/app/actions/transactions.ts`
- Modify: `src/app/actions/budgets.ts`
- Test: `src/lib/__tests__/analytics-reads.test.ts`

**Interfaces:**
- Produces in `src/lib/db/budget-mappers.ts`: `mapDashboardBudgets`, `buildBudgetChartSeries`
- Produces in `src/lib/db/dashboard-formatters.ts`: `buildSpendingInsight`, `mapUpcomingBills`, `mapRecentTransactions`
- Produces in `src/lib/db/dashboard-analytics.ts`: `getDashboardAnalyticsInTx(tx: AuthDbTx, userId: string)`
- Produces in `src/lib/db/health-analytics.ts`: `getMonthFinancialHealthInTx(tx: AuthDbTx, userId: string, month: number, year: number)`
- Produces in `src/lib/db/budget-analytics.ts`: `getBudgetsInTx(tx, userId, firstOfMonth, lastOfMonth)`, `getBudgetDetailInTx(tx, userId, id)`

- [x] **Step 1: Write the failing unit tests**

Create `src/lib/__tests__/analytics-reads.test.ts`:

```typescript
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildBudgetChartSeries,
  mapDashboardBudgets,
} from "@/lib/db/budget-mappers";

describe("mapDashboardBudgets", () => {
  it("sums budget limits and spent amounts via cents and marks over/near flags", () => {
    const result = mapDashboardBudgets([
      {
        id: "b1",
        amount: "1000000.00",
        spent: "900000.00",
        categoryName: "Food",
        categoryIcon: "UtensilsCrossed",
        categoryColor: "#EF4444",
      },
      {
        id: "b2",
        amount: "500000.00",
        spent: "600000.00",
        categoryName: "Shopping",
        categoryIcon: "ShoppingBag",
        categoryColor: "#EC4899",
      },
    ]);

    assert.equal(result.totalBudget, 1500000);
    assert.equal(result.totalBudgetSpent, 1500000);
    assert.equal(result.categoryBudgets[0].isNear, true);
    assert.equal(result.categoryBudgets[0].isOver, false);
    assert.equal(result.categoryBudgets[1].isNear, false);
    assert.equal(result.categoryBudgets[1].isOver, true);
  });
});

describe("buildBudgetChartSeries", () => {
  it("builds recommended, actual, and projected series cleanly without timezone shifts", () => {
    const res = buildBudgetChartSeries({
      budgetAmount: 300000,
      startDate: "2026-12-01",
      endDate: "2026-12-03",
      todayStr: "2026-12-02",
      spentByDate: { "2026-12-01": 50000, "2026-12-02": 50000 },
    });

    assert.equal(res.totalDays, 3);
    assert.equal(res.daysElapsed, 2);
    assert.equal(res.daysRemaining, 1);
    assert.equal(res.dailySafeSpend, 200000);
    assert.equal(res.chartData[0].actual, 50000);
    assert.equal(res.chartData[1].actual, 100000);
    assert.equal(res.chartData[1].projected, 100000);
    assert.equal(res.chartData[2].actual, null);
    assert.equal(res.chartData[2].projected, 150000);
  });
});
```

- [x] **Step 2: Run test to verify it fails (RED)**

Run: `npm test -- src/lib/__tests__/analytics-reads.test.ts`
Expected: FAIL with `Cannot find module '@/lib/db/budget-mappers'`.

- [x] **Step 3: Implement `budget-mappers.ts`, `analytics-reads.ts`, and wire `dashboard.ts`, `transactions.ts`, `budgets.ts`**

Create `src/lib/db/budget-mappers.ts`:

```typescript
import {
  addDaysToDateString,
  diffCalendarDays,
  formatCalendarDate,
  fromCents,
  toCents,
} from "@/lib/utils";
import type {
  BudgetChartDataPoint,
} from "@/app/actions/budgets";
import type { CategoryBudgetStatus } from "@/app/actions/dashboard";

export function mapDashboardBudgets(
  rows: Array<{
    id: string;
    amount: string;
    spent: string;
    categoryName: string | null;
    categoryIcon: string | null;
    categoryColor: string | null;
  }>,
): {
  totalBudget: number;
  totalBudgetSpent: number;
  categoryBudgets: CategoryBudgetStatus[];
} {
  let totalBudgetCents = 0;
  let totalSpentCents = 0;
  const categoryBudgets: CategoryBudgetStatus[] = [];

  for (const row of rows) {
    const budgetCents = toCents(row.amount);
    const spentCents = toCents(row.spent);
    totalBudgetCents += budgetCents;
    totalSpentCents += spentCents;

    const budgetAmount = Number(fromCents(budgetCents));
    const spentAmount = Number(fromCents(spentCents));
    const percentage =
      budgetCents > 0 ? Math.round((spentCents / budgetCents) * 100) : 0;
    const isOver = spentCents > budgetCents;
    const isNear = percentage >= 85 && !isOver;

    categoryBudgets.push({
      id: row.id,
      categoryName: row.categoryName || "Category",
      categoryIcon: row.categoryIcon || "Package",
      categoryColor: row.categoryColor || "#10B981",
      budgetAmount,
      spentAmount,
      percentage,
      isOver,
      isNear,
    });
  }

  return {
    totalBudget: Number(fromCents(totalBudgetCents)),
    totalBudgetSpent: Number(fromCents(totalSpentCents)),
    categoryBudgets,
  };
}

export function buildBudgetChartSeries(params: {
  budgetAmount: number;
  startDate: string;
  endDate: string;
  todayStr: string;
  spentByDate: Record<string, number>;
}): {
  totalDays: number;
  daysElapsed: number;
  daysRemaining: number;
  dailySafeSpend: number;
  chartData: BudgetChartDataPoint[];
} {
  const { budgetAmount, startDate, endDate, todayStr, spentByDate } = params;
  const dateList: string[] = [];
  let cursor = startDate;
  while (cursor <= endDate && dateList.length < 3660) {
    dateList.push(cursor);
    cursor = addDaysToDateString(cursor, 1);
  }

  const totalDays = Math.max(1, dateList.length);
  const totalSpentCents = Object.values(spentByDate).reduce(
    (sum, v) => sum + toCents(v),
    0,
  );
  const remaining = Number(fromCents(toCents(budgetAmount) - totalSpentCents));

  let todayIndex = dateList.indexOf(todayStr);
  if (todayIndex === -1) {
    todayIndex = todayStr < dateList[0] ? -1 : dateList.length - 1;
  }

  const daysElapsed = Math.min(totalDays, Math.max(1, todayIndex + 1));
  const daysRemaining = Math.max(0, diffCalendarDays(todayStr, endDate));
  const dailySafeSpend =
    daysRemaining > 0 ? Math.max(0, Math.round(remaining / daysRemaining)) : 0;

  let spentUpToToday = 0;
  for (let i = 0; i <= Math.min(todayIndex, dateList.length - 1); i++) {
    if (i >= 0) {
      spentUpToToday += spentByDate[dateList[i]] || 0;
    }
  }

  const currentDailyRate = daysElapsed > 0 ? spentUpToToday / daysElapsed : 0;
  let runningActual = 0;
  const chartData: BudgetChartDataPoint[] = [];

  for (let i = 0; i < dateList.length; i++) {
    const dStr = dateList[i];
    const dayNum = i + 1;
    const label = formatCalendarDate(dStr, { month: "short", day: "numeric" });
    const recommended = Math.round((budgetAmount / totalDays) * dayNum);

    let actual: number | null = null;
    if (i <= todayIndex) {
      runningActual += spentByDate[dStr] || 0;
      actual = runningActual;
    }

    let projected: number | null = null;
    if (todayIndex === -1) {
      projected = Math.round((budgetAmount / totalDays) * dayNum);
    } else if (i === todayIndex) {
      projected = actual;
    } else if (i > todayIndex) {
      const daysAhead = i - todayIndex;
      projected = Math.round(spentUpToToday + currentDailyRate * daysAhead);
    }

    chartData.push({ date: label, rawDate: dStr, recommended, actual, projected });
  }

  return { totalDays, daysElapsed, daysRemaining, dailySafeSpend, chartData };
}
```

Create `src/lib/db/dashboard-formatters.ts`:

```typescript
import { fromCents, toCents } from "@/lib/utils";
import type { SortedExpenseCategory } from "./monthly-summary";
import type { SpendingInsight } from "@/app/actions/dashboard";

export function buildSpendingInsight(params: {
  income: number;
  expense: number;
  sortedCategories: SortedExpenseCategory[];
}): SpendingInsight | null {
  const { income, expense, sortedCategories } = params;
  const topCategoryData = sortedCategories[0] ?? null;
  const topCategory =
    topCategoryData && expense > 0
      ? {
          ...topCategoryData,
          percentage: Math.round((topCategoryData.amount / expense) * 100),
        }
      : null;

  const spendingRate = income > 0 ? Math.round((expense / income) * 100) : null;
  if (spendingRate !== null) {
    if (spendingRate > 100) {
      return {
        type: "warning",
        headline: `You spent ${spendingRate}% of monthly income`,
        subtext: topCategory
          ? `Top category: ${topCategory.name} (${topCategory.percentage}% of spending)`
          : "Expenses exceed your income this month",
        spendingRate,
        topCategory,
      };
    }
    if (spendingRate >= 80) {
      return {
        type: "warning",
        headline: `You spent ${spendingRate}% of monthly income`,
        subtext: topCategory
          ? `Top category: ${topCategory.name} (${topCategory.percentage}% of spending)`
          : "Approaching monthly income limit",
        spendingRate,
        topCategory,
      };
    }
    return {
      type: "positive",
      headline: `You spent ${spendingRate}% of monthly income`,
      subtext: topCategory
        ? `Top category: ${topCategory.name} (${topCategory.percentage}%)`
        : `Great pace! ${100 - spendingRate}% of income preserved`,
      spendingRate,
      topCategory,
    };
  }

  if (topCategory) {
    return {
      type: "info",
      headline: `Top expense: ${topCategory.name}`,
      subtext: `${topCategory.percentage}% of total expenses this month`,
      spendingRate: null,
      topCategory,
    };
  }
  return null;
}

export function mapUpcomingBills(
  rows: Array<{
    id: string;
    name: string;
    amount: string;
    frequency: string;
    nextDueDate: string;
    catId: string | null;
    catName: string | null;
    catIcon: string | null;
    catColor: string | null;
    accId: string | null;
    accName: string | null;
  }>,
) {
  return rows.map((bill) => ({
    id: bill.id,
    name: bill.name,
    amount: Number(fromCents(toCents(bill.amount))),
    frequency: bill.frequency,
    next_due_date: bill.nextDueDate,
    categories: bill.catName
      ? {
          id: bill.catId ?? undefined,
          name: bill.catName,
          icon: bill.catIcon ?? "Package",
          color: bill.catColor ?? "#10B981",
        }
      : null,
    accounts: bill.accName
      ? { id: bill.accId ?? undefined, name: bill.accName }
      : null,
  }));
}

export function mapRecentTransactions(
  rows: Array<{
    id: string;
    type: string;
    amount: string;
    note: string | null;
    transactionDate: string;
    isSettled: boolean;
    catId: string | null;
    catName: string | null;
    catIcon: string | null;
    catColor: string | null;
    catScope: string | null;
    accId: string | null;
    accName: string | null;
  }>,
) {
  return rows.map((r) => ({
    id: r.id,
    type: r.type as "income" | "expense",
    amount: Number(fromCents(toCents(r.amount))),
    note: r.note,
    transaction_date: r.transactionDate,
    is_settled: r.isSettled,
    categories: r.catName
      ? {
          id: r.catId ?? undefined,
          name: r.catName,
          icon: r.catIcon ?? "Package",
          color: r.catColor ?? "#10B981",
          scope: r.catScope ?? "personal",
        }
      : null,
    accounts: r.accName
      ? { id: r.accId ?? undefined, name: r.accName }
      : null,
  }));
}
```

Create `src/lib/db/dashboard-analytics.ts`:

```typescript
import { and, asc, desc, eq, gte, isNull, lte, ne, sql } from "drizzle-orm";
import type { AuthDbTx } from "./auth-db";
import { mapDashboardBudgets } from "./budget-mappers";
import {
  buildSpendingInsight,
  mapRecentTransactions,
  mapUpcomingBills,
} from "./dashboard-formatters";
import { getMonthlyCashflowInTx } from "./monthly-summary";
import { notTransferSql } from "./predicates";
import {
  accounts,
  budgets,
  categories,
  recurringBills,
  transactions,
} from "./schema";
import { calculateFinancialHealth } from "@/lib/financial-health";
import {
  addDaysToDateString,
  formatCalendarDate,
  fromCents,
  getJakartaDateParts,
  getJakartaMonthRange,
  getJakartaToday,
  sumAmounts,
  toCents,
} from "@/lib/utils";
import type { BusinessSummary } from "@/app/actions/dashboard";

export async function getDashboardAnalyticsInTx(
  tx: AuthDbTx,
  userId: string,
) {
  const { month: currentMonth, year: currentYear } = getJakartaDateParts();
  const { startDate: firstOfMonth, endDate: lastOfMonth } =
    getJakartaMonthRange(currentMonth, currentYear);
  const today = getJakartaToday();
  const trendStartDate = addDaysToDateString(today, -29);
  const prevMonth = currentMonth === 1 ? 12 : currentMonth - 1;
  const prevYear = currentMonth === 1 ? currentYear - 1 : currentYear;
  const { startDate: firstOfPrevMonth, endDate: lastOfPrevMonth } =
    getJakartaMonthRange(prevMonth, prevYear);

  // 1. Active accounts
  const accountRows = await tx
    .select({
      id: accounts.id,
      name: accounts.name,
      type: accounts.type,
      icon: accounts.icon,
      balance: accounts.balance,
    })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), isNull(accounts.deletedAt)))
    .orderBy(asc(accounts.createdAt));

  // 2. Onboarding activity counts
  const [txCountRow] = await tx
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(transactions)
    .where(and(eq(transactions.userId, userId), isNull(transactions.deletedAt)));

  const [budgetCountRow] = await tx
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(budgets)
    .where(and(eq(budgets.userId, userId), isNull(budgets.deletedAt)));

  // 3. Shared monthly personal + business summary & category breakdown
  const monthlySummary = await getMonthlyCashflowInTx(
    tx,
    userId,
    firstOfMonth,
    lastOfMonth,
  );

  // 4. 30-day personal expense trend (excluding transfers & business scope)
  const trendRows = await tx
    .select({
      transactionDate: transactions.transactionDate,
      total: sql<string>`COALESCE(SUM(${transactions.amount}), 0)::text`,
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .where(
      and(
        eq(transactions.userId, userId),
        isNull(transactions.deletedAt),
        eq(transactions.type, "expense"),
        gte(transactions.transactionDate, trendStartDate),
        lte(transactions.transactionDate, today),
        ne(categories.scope, "business"),
        notTransferSql,
      ),
    )
    .groupBy(transactions.transactionDate);

  // 5. Previous-month personal expense total
  const [prevExpenseRow] = await tx
    .select({
      total: sql<string>`COALESCE(SUM(${transactions.amount}), 0)::text`,
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .where(
      and(
        eq(transactions.userId, userId),
        isNull(transactions.deletedAt),
        eq(transactions.type, "expense"),
        gte(transactions.transactionDate, firstOfPrevMonth),
        lte(transactions.transactionDate, lastOfPrevMonth),
        ne(categories.scope, "business"),
        notTransferSql,
      ),
    );

  // 6. Active overlapping budgets with SQL-aggregated spent totals
  const budgetRows = await tx
    .select({
      id: budgets.id,
      amount: budgets.amount,
      categoryName: categories.name,
      categoryIcon: categories.icon,
      categoryColor: categories.color,
      spent: sql<string>`COALESCE(SUM(${transactions.amount}), 0)::text`,
    })
    .from(budgets)
    .leftJoin(categories, eq(budgets.categoryId, categories.id))
    .leftJoin(
      transactions,
      and(
        eq(transactions.userId, userId),
        eq(transactions.categoryId, budgets.categoryId),
        eq(transactions.type, "expense"),
        isNull(transactions.deletedAt),
        gte(transactions.transactionDate, budgets.startDate),
        lte(transactions.transactionDate, budgets.endDate),
        notTransferSql,
      ),
    )
    .where(
      and(
        eq(budgets.userId, userId),
        isNull(budgets.deletedAt),
        lte(budgets.startDate, lastOfMonth),
        gte(budgets.endDate, firstOfMonth),
      ),
    )
    .groupBy(
      budgets.id,
      budgets.amount,
      categories.name,
      categories.icon,
      categories.color,
    );

  // 7. Top 3 upcoming active recurring bills
  const upcomingBillsRows = await tx
    .select({
      id: recurringBills.id,
      name: recurringBills.name,
      amount: recurringBills.amount,
      frequency: recurringBills.frequency,
      nextDueDate: recurringBills.nextDueDate,
      catId: categories.id,
      catName: categories.name,
      catIcon: categories.icon,
      catColor: categories.color,
      accId: accounts.id,
      accName: accounts.name,
    })
    .from(recurringBills)
    .leftJoin(categories, eq(recurringBills.categoryId, categories.id))
    .leftJoin(accounts, eq(recurringBills.accountId, accounts.id))
    .where(
      and(
        eq(recurringBills.userId, userId),
        isNull(recurringBills.deletedAt),
        eq(recurringBills.isActive, true),
      ),
    )
    .orderBy(asc(recurringBills.nextDueDate))
    .limit(3);

  // 8. Latest 5 active recent transactions
  const recentTxRows = await tx
    .select({
      id: transactions.id,
      type: transactions.type,
      amount: transactions.amount,
      note: transactions.note,
      transactionDate: transactions.transactionDate,
      isSettled: transactions.isSettled,
      catId: categories.id,
      catName: categories.name,
      catIcon: categories.icon,
      catColor: categories.color,
      catScope: categories.scope,
      accId: accounts.id,
      accName: accounts.name,
    })
    .from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(and(eq(transactions.userId, userId), isNull(transactions.deletedAt)))
    .orderBy(desc(transactions.transactionDate), desc(transactions.createdAt))
    .limit(5);

  const normalizedAccounts = accountRows.map((a) => ({
    id: a.id,
    name: a.name,
    type: a.type as "cash" | "bank" | "e-wallet",
    icon: a.icon,
    balance: Number(fromCents(toCents(a.balance))),
  }));
  const totalBalance = sumAmounts(accountRows.map((a) => a.balance));

  const spendingByDate: Record<string, number> = {};
  for (const row of trendRows) {
    spendingByDate[row.transactionDate] = Number(fromCents(toCents(row.total)));
  }

  const spendingTrend = Array.from({ length: 30 }, (_, index) => {
    const rawDate = addDaysToDateString(trendStartDate, index);
    return {
      date: rawDate,
      label: formatCalendarDate(rawDate, { month: "short", day: "numeric" }),
      amount: spendingByDate[rawDate] ?? 0,
    };
  });

  const income = monthlySummary.effectiveIncome;
  const expense = monthlySummary.personalExpense;

  const businessSummary: BusinessSummary = {
    revenue: monthlySummary.businessRevenue,
    expenses: monthlySummary.businessExpenses,
    netProfit: monthlySummary.businessNetProfit,
    profitMargin: monthlySummary.businessProfitMargin,
    transactionCount: monthlySummary.businessTransactionCount,
    hasBusinessActivity: monthlySummary.hasBusinessActivity,
  };

  const { totalBudget, totalBudgetSpent, categoryBudgets } =
    mapDashboardBudgets(budgetRows);

  const insight = buildSpendingInsight({
    income,
    expense,
    sortedCategories: monthlySummary.sortedCategories,
  });

  const prevMonthExpense = Number(
    fromCents(toCents(prevExpenseRow?.total ?? "0")),
  );
  const momComparison =
    prevMonthExpense > 0
      ? {
          lastMonthTotal: prevMonthExpense,
          diffPercentage: Math.round(
            ((expense - prevMonthExpense) / prevMonthExpense) * 100,
          ),
          isLower: expense < prevMonthExpense,
        }
      : null;

  const categorySpendingBreakdown = monthlySummary.sortedCategories.map(
    (cat) => ({
      name: cat.name,
      amount: cat.amount,
      percentage: expense > 0 ? Math.round((cat.amount / expense) * 100) : 0,
      color: cat.color,
      icon: cat.icon,
    }),
  );

  const upcomingBills = mapUpcomingBills(upcomingBillsRows);
  const hasOverdueBills = upcomingBills.some(
    (bill) => bill.next_due_date < today,
  );

  const financialHealth = calculateFinancialHealth({
    income,
    expense,
    totalBalance,
    totalBudget,
    totalBudgetSpent,
    hasOverdueBills,
  });

  const recentTransactions = mapRecentTransactions(recentTxRows);

  return {
    totalBalance,
    income,
    expense,
    accounts: normalizedAccounts,
    hasAccount: normalizedAccounts.length > 0,
    hasTransaction: (txCountRow?.count ?? 0) > 0,
    hasBudget: (budgetCountRow?.count ?? 0) > 0,
    totalBudget,
    totalBudgetSpent,
    categoryBudgets,
    spendingInsight: insight,
    spendingTrend,
    categorySpendingBreakdown,
    momComparison,
    upcomingBills,
    financialHealth,
    businessSummary,
    recentTransactions,
  };
}
```

Create `src/lib/db/health-analytics.ts`:

```typescript
import { and, eq, gte, isNull, lte } from "drizzle-orm";
import type { AuthDbTx } from "./auth-db";
import { getMonthlyCashflowInTx } from "./monthly-summary";
import { accounts, budgets, recurringBills } from "./schema";
import { calculateFinancialHealth } from "@/lib/financial-health";
import { getJakartaMonthRange, getJakartaToday, sumAmounts } from "@/lib/utils";

export async function getMonthFinancialHealthInTx(
  tx: AuthDbTx,
  userId: string,
  month: number,
  year: number,
) {
  const { startDate, endDate } = getJakartaMonthRange(month, year);
  const summary = await getMonthlyCashflowInTx(tx, userId, startDate, endDate);

  const accountRows = await tx
    .select({ balance: accounts.balance })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), isNull(accounts.deletedAt)));
  const totalBalance = sumAmounts(accountRows.map((a) => a.balance));

  const budgetRows = await tx
    .select({ amount: budgets.amount })
    .from(budgets)
    .where(
      and(
        eq(budgets.userId, userId),
        isNull(budgets.deletedAt),
        lte(budgets.startDate, endDate),
        gte(budgets.endDate, startDate),
      ),
    );
  const totalBudget = sumAmounts(budgetRows.map((b) => b.amount));

  const todayStr = getJakartaToday();
  const billRows = await tx
    .select({ nextDueDate: recurringBills.nextDueDate })
    .from(recurringBills)
    .where(
      and(
        eq(recurringBills.userId, userId),
        isNull(recurringBills.deletedAt),
        eq(recurringBills.isActive, true),
      ),
    );
  const hasOverdueBills = billRows.some((b) => b.nextDueDate < todayStr);

  return calculateFinancialHealth({
    income: summary.effectiveIncome,
    expense: summary.personalExpense,
    totalBalance,
    totalBudget,
    totalBudgetSpent: summary.personalExpense,
    hasOverdueBills,
    month,
    year,
  });
}
```

Create `src/lib/db/budget-analytics.ts`:

```typescript
import { and, asc, desc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import type { AuthDbTx } from "./auth-db";
import { buildBudgetChartSeries } from "./budget-mappers";
import { notTransferSql } from "./predicates";
import { accounts, budgets, categories, transactions } from "./schema";
import { fromCents, getJakartaToday, sumAmounts, toCents } from "@/lib/utils";
import type {
  BudgetDetailResult,
  BudgetQueryResult,
  BudgetTransactionItem,
} from "@/app/actions/budgets";

export async function getBudgetsInTx(
  tx: AuthDbTx,
  userId: string,
  firstOfMonth: string,
  lastOfMonth: string,
): Promise<BudgetQueryResult[]> {
  const rows = await tx
    .select({
      id: budgets.id,
      amount: budgets.amount,
      startDate: budgets.startDate,
      endDate: budgets.endDate,
      month: budgets.month,
      year: budgets.year,
      catId: categories.id,
      catName: categories.name,
      catIcon: categories.icon,
      catColor: categories.color,
      spent: sql<string>`COALESCE(SUM(${transactions.amount}), 0)::text`,
    })
    .from(budgets)
    .leftJoin(categories, eq(budgets.categoryId, categories.id))
    .leftJoin(
      transactions,
      and(
        eq(transactions.userId, userId),
        eq(transactions.categoryId, budgets.categoryId),
        eq(transactions.type, "expense"),
        isNull(transactions.deletedAt),
        gte(transactions.transactionDate, budgets.startDate),
        lte(transactions.transactionDate, budgets.endDate),
        notTransferSql,
      ),
    )
    .where(
      and(
        eq(budgets.userId, userId),
        isNull(budgets.deletedAt),
        lte(budgets.startDate, lastOfMonth),
        gte(budgets.endDate, firstOfMonth),
      ),
    )
    .groupBy(
      budgets.id,
      budgets.amount,
      budgets.startDate,
      budgets.endDate,
      budgets.month,
      budgets.year,
      categories.id,
      categories.name,
      categories.icon,
      categories.color,
    )
    .orderBy(asc(budgets.startDate));

  return rows.map((row) => ({
    id: row.id,
    amount: Number(fromCents(toCents(row.amount))),
    startDate: row.startDate,
    endDate: row.endDate,
    month: row.month,
    year: row.year,
    category: row.catId
      ? {
          id: row.catId,
          name: row.catName ?? "Category",
          icon: row.catIcon ?? "Package",
          color: row.catColor ?? "#10B981",
        }
      : null,
    spent: Number(fromCents(toCents(row.spent))),
  }));
}

export async function getBudgetDetailInTx(
  tx: AuthDbTx,
  userId: string,
  id: string,
): Promise<BudgetDetailResult> {
  const [budgetRow] = await tx
    .select({
      id: budgets.id,
      amount: budgets.amount,
      startDate: budgets.startDate,
      endDate: budgets.endDate,
      month: budgets.month,
      year: budgets.year,
      categoryId: budgets.categoryId,
      catName: categories.name,
      catIcon: categories.icon,
      catColor: categories.color,
    })
    .from(budgets)
    .leftJoin(categories, eq(budgets.categoryId, categories.id))
    .where(
      and(
        eq(budgets.id, id),
        eq(budgets.userId, userId),
        isNull(budgets.deletedAt),
      ),
    )
    .limit(1);

  if (!budgetRow) {
    throw new Error("Budget not found");
  }

  const category = budgetRow.catName
    ? {
        id: budgetRow.categoryId,
        name: budgetRow.catName,
        icon: budgetRow.catIcon ?? "Package",
        color: budgetRow.catColor ?? "#6B7280",
      }
    : null;

  const rawTxns = await tx
    .select({
      id: transactions.id,
      type: transactions.type,
      amount: transactions.amount,
      note: transactions.note,
      transactionDate: transactions.transactionDate,
      accountName: accounts.name,
    })
    .from(transactions)
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(
      and(
        eq(transactions.userId, userId),
        isNull(transactions.deletedAt),
        eq(transactions.categoryId, budgetRow.categoryId),
        eq(transactions.type, "expense"),
        gte(transactions.transactionDate, budgetRow.startDate),
        lte(transactions.transactionDate, budgetRow.endDate),
      ),
    )
    .orderBy(desc(transactions.transactionDate));

  const txItems: BudgetTransactionItem[] = rawTxns.map((t) => ({
    id: t.id,
    type: t.type as "income" | "expense",
    amount: Number(fromCents(toCents(t.amount))),
    note: t.note,
    transaction_date: t.transactionDate,
    categoryName: category?.name ?? "Category",
    categoryIcon: category?.icon ?? "Package",
    categoryColor: category?.color ?? "#6B7280",
    accountName: t.accountName ?? undefined,
  }));

  const totalSpent = sumAmounts(txItems.map((t) => t.amount));
  const budgetAmount = Number(fromCents(toCents(budgetRow.amount)));
  const remaining = Number(
    fromCents(toCents(budgetAmount) - toCents(totalSpent)),
  );
  const percentage =
    budgetAmount > 0 ? (totalSpent / budgetAmount) * 100 : 100;

  const spentByDate: Record<string, number> = {};
  for (const t of txItems) {
    spentByDate[t.transaction_date] = sumAmounts([
      spentByDate[t.transaction_date] ?? 0,
      t.amount,
    ]);
  }

  const series = buildBudgetChartSeries({
    budgetAmount,
    startDate: budgetRow.startDate,
    endDate: budgetRow.endDate,
    todayStr: getJakartaToday(),
    spentByDate,
  });

  return {
    id: budgetRow.id,
    amount: budgetAmount,
    startDate: budgetRow.startDate,
    endDate: budgetRow.endDate,
    month: budgetRow.month,
    year: budgetRow.year,
    category,
    spent: totalSpent,
    remaining,
    percentage,
    ...series,
    transactions: txItems,
  };
}
```

Update callers:
- `src/app/actions/dashboard.ts` (import `withAuthDb` from `@/lib/db/auth-db` and `getDashboardAnalyticsInTx` from `@/lib/db/dashboard-analytics`; keep `export type { FinancialHealthResult }` and the 3 exported interfaces `CategoryBudgetStatus`, `BusinessSummary`, `SpendingInsight` intact):
```typescript
import { withAuthDb } from "@/lib/db/auth-db";
import { getDashboardAnalyticsInTx } from "@/lib/db/dashboard-analytics";

export async function getDashboardData() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  return withAuthDb(user.id, (tx) => getDashboardAnalyticsInTx(tx, user.id));
}
```
- `src/app/actions/transactions.ts` (import `getMonthlyCashflowInTx` from `@/lib/db/monthly-summary` and `getMonthFinancialHealthInTx` from `@/lib/db/health-analytics`; remove the duplicated inline `isTransfer` and `getCatScope` helpers):
```typescript
import { getMonthlyCashflowInTx } from "@/lib/db/monthly-summary";
import { getMonthFinancialHealthInTx } from "@/lib/db/health-analytics";

export async function getMonthSummary(month: number, year: number) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const { startDate, endDate } = getJakartaMonthRange(month, year);
  const summary = await withAuthDb(user.id, (tx) =>
    getMonthlyCashflowInTx(tx, user.id, startDate, endDate),
  );
  return {
    income: summary.effectiveIncome,
    expense: summary.personalExpense,
    net: summary.net,
  };
}

export async function getMonthFinancialHealth(month: number, year: number) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  return withAuthDb(user.id, (tx) =>
    getMonthFinancialHealthInTx(tx, user.id, month, year),
  );
}
```
- `src/app/actions/budgets.ts` (import `withAuthDb` from `@/lib/db/auth-db` and `getBudgetsInTx`, `getBudgetDetailInTx` from `@/lib/db/budget-analytics`):
```typescript
import { withAuthDb } from "@/lib/db/auth-db";
import {
  getBudgetDetailInTx,
  getBudgetsInTx,
} from "@/lib/db/budget-analytics";

export async function getBudgets(
  month?: number,
  year?: number,
): Promise<BudgetQueryResult[]> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const { startDate: firstOfMonth, endDate: lastOfMonth } =
    getJakartaMonthRange(month, year);
  return withAuthDb(user.id, (tx) =>
    getBudgetsInTx(tx, user.id, firstOfMonth, lastOfMonth),
  );
}

export async function getBudgetDetail(id: string): Promise<BudgetDetailResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  return withAuthDb(user.id, (tx) => getBudgetDetailInTx(tx, user.id, id));
}
```

- [x] **Step 4: Run test to verify it passes (GREEN)**

Run: `npm test -- src/lib/__tests__/analytics-reads.test.ts`
Expected: PASS (`2/2` tests).

- [x] **Step 5: Commit**

```bash
git add src/lib/db/budget-mappers.ts src/lib/db/dashboard-formatters.ts src/lib/db/dashboard-analytics.ts src/lib/db/health-analytics.ts src/lib/db/budget-analytics.ts src/app/actions/dashboard.ts src/app/actions/transactions.ts src/app/actions/budgets.ts src/lib/__tests__/analytics-reads.test.ts
git commit -m "feat(analytics): migrate dashboard, month summary, and budget reads to Drizzle withAuthDb"
```

---

### Task 5: Live RLS Integration Coverage, Documentation Sync & Full Verification

**Files:**
- Modify: `src/lib/__tests__/rls.test.ts`
- Modify: `AGENTS.md`
- Modify: `docs/architecture-system-invariants.md`

- [x] **Step 1: Add `withAuthDb` cross-tenant RLS test to `src/lib/__tests__/rls.test.ts`**

Add to `src/lib/__tests__/rls.test.ts` (importing `eq` from `drizzle-orm`, `withAuthDb` from `@/lib/db/auth-db`, and `accounts` from `@/lib/db/schema`):

```typescript
const databaseUrl = process.env.DATABASE_URL;

it(
  "enforces Supabase RLS inside Drizzle withAuthDb transactions",
  {
    skip:
      !url || !anon || !serviceRoleKey || !databaseUrl
        ? "requires Supabase env vars and DATABASE_URL"
        : false,
  },
  async () => {
    const admin = createClient(url!, serviceRoleKey!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const emailA = `drizzle-rls-a-${suffix}@example.com`;
    const emailB = `drizzle-rls-b-${suffix}@example.com`;
    const password = "TestPassword123!";
    let userAId: string | undefined;
    let userBId: string | undefined;

    try {
      const [{ data: uA }, { data: uB }] = await Promise.all([
        admin.auth.admin.createUser({ email: emailA, password, email_confirm: true }),
        admin.auth.admin.createUser({ email: emailB, password, email_confirm: true }),
      ]);
      userAId = uA.user?.id;
      userBId = uB.user?.id;
      assert.ok(userAId && userBId);

      const { data: accB } = await admin
        .from("accounts")
        .select("id")
        .eq("user_id", userBId)
        .limit(1)
        .single();
      assert.ok(accB);

      const leakedRows = await withAuthDb(userAId, (tx) =>
        tx.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, accB.id)),
      );
      assert.equal(leakedRows.length, 0);

      const updatedRows = await withAuthDb(userAId, (tx) =>
        tx
          .update(accounts)
          .set({ name: "Hijacked" })
          .where(eq(accounts.id, accB.id))
          .returning({ id: accounts.id }),
      );
      assert.equal(updatedRows.length, 0);
    } finally {
      if (userAId) await admin.auth.admin.deleteUser(userAId);
      if (userBId) await admin.auth.admin.deleteUser(userBId);
    }
  },
);
```

- [x] **Step 2: Update `AGENTS.md` and `docs/architecture-system-invariants.md`**

Update the Data Access & Migration Reality section in `AGENTS.md` and Sections 1–4 in `docs/architecture-system-invariants.md` to document the **Hybrid Drizzle + `@supabase/ssr`** split:
- `withAuthDb` (`src/lib/db/auth-db.ts`) is mandatory for all Drizzle queries/transactions (never import raw `db` in Server Actions).
- `src/lib/db/index.ts` uses `prepare: false` for Supavisor transaction pooling (`port 6543`).
- `dashboard.ts`, `budgets.ts`, `createTransaction`, `settleTransaction`, `deleteTransaction`, and `adjustAccountBalance` run through Drizzle `withAuthDb`; Auth, simple CRUD, and `0011`/`0012` RPCs stay on `@supabase/ssr`.
- Keep `drizzle-kit push` forbidden; `supabase/migrations/*.sql` + `scripts/migrate.ts` remain authoritative.
- Update line-count inventory in `docs/architecture-system-invariants.md` after shrinking `dashboard.ts`, `budgets.ts`, and `transactions.ts`.

- [x] **Step 3: Run full verification suite**

Run:
```bash
npm test
npx tsc --noEmit
npm run lint
```
Expected: All unit tests pass with `0` failures, `npx tsc --noEmit` exits `0`, and `npm run lint` exits `0`.

- [x] **Step 4: Commit**

```bash
git add src/lib/__tests__/rls.test.ts AGENTS.md docs/architecture-system-invariants.md
git commit -m "docs,test: document hybrid Drizzle RLS invariants and add withAuthDb isolation test"
```
