# Split `src/app/actions/transactions.ts` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Decompose `src/app/actions/transactions.ts` (`416 LOC`) into `query-helpers.ts`, `transaction-reads.ts`, and a thin `"use server"` coordinator (`<= 210 LOC`), add unit tests for the extracted pure helpers, update `capacitor-offline-contract.test.ts`, and promote `transactions.ts` to `hardFail: true` in `scripts/drift-check.ts` with zero behavioral changes.

**Architecture:** Move pure helpers (`normalizeAccountLabel`, `toDeterministicUuid`, `sanitizeSearch`) into `src/lib/transactions/query-helpers.ts`, move the 4 PostgREST read queries into `src/lib/transactions/transaction-reads.ts`, introduce a file-local `requireAuth()` inside `src/app/actions/transactions.ts`, and keep all 12 exported Server Action signatures + `FinancialHealthResult` re-export unchanged.

**Tech Stack:** TypeScript 5.x (strict), Next.js 16.3.1 Server Actions, `@supabase/ssr`, Drizzle ORM `withAuthDb`, Node.js native test runner (`tsx --test`, zero new dependencies).

**Audit:** [audit-transactions-actions.md](../../audit-transactions-actions.md)  
**Spec:** [2026-12-22-split-transactions-actions-design.md](../specs/2026-12-22-split-transactions-actions-design.md)  
**Handover:** [2026-12-22-split-transactions-actions.md](../../handovers/2026-12-22-split-transactions-actions.md)

## Global Constraints

- Zero behavioral changes (do NOT change `getTransactionCounts` error handling, validation messages, `revalidatePath` calls, or return shapes).
- Zero caller edits outside `src/lib/__tests__/capacitor-offline-contract.test.ts`.
- Zero new entries in `package.json` `dependencies` or `devDependencies`.
- All 3 modules (`query-helpers.ts`, `transaction-reads.ts`, `transactions.ts`) must be `<= 250 LOC` and registered `hardFail: true` in `scripts/drift-check.ts`.
- Strict TypeScript (`tsc --noEmit` 0 errors, no `any` types).

---

### Task 1: Pure Helpers (`query-helpers.ts`) & Unit Tests

**Files:**
- Create: `src/lib/transactions/query-helpers.ts`
- Test: `src/lib/__tests__/query-helpers.test.ts`

**Interfaces:**
- Produces: `normalizeAccountLabel<T>(row: T): T`, `toDeterministicUuid(input: string): string`, `sanitizeSearch(raw?: string): string | null`.

- [x] **Step 1: Write failing tests in `src/lib/__tests__/query-helpers.test.ts`**

```ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAccountLabel,
  sanitizeSearch,
  toDeterministicUuid,
} from '@/lib/transactions/query-helpers';

describe('query-helpers', () => {
  it('formats active and archived accounts in object, array, and null shapes', () => {
    assert.deepEqual(
      normalizeAccountLabel({ id: '1', accounts: { id: 'a', name: 'BCA', deleted_at: null } }),
      { id: '1', accounts: { id: 'a', name: 'BCA', deleted_at: null } },
    );
    assert.deepEqual(
      normalizeAccountLabel({
        id: '2',
        accounts: { id: 'a', name: 'BCA', deleted_at: '2026-12-19T00:00:00.000Z' },
      }),
      {
        id: '2',
        accounts: { id: 'a', name: 'BCA (Archived)', deleted_at: '2026-12-19T00:00:00.000Z' },
      },
    );
    assert.deepEqual(
      normalizeAccountLabel({
        id: '3',
        accounts: [{ name: 'Cash', deleted_at: '2026-12-19T00:00:00.000Z' }],
      }),
      {
        id: '3',
        accounts: [{ name: 'Cash (Archived)', deleted_at: '2026-12-19T00:00:00.000Z' }],
      },
    );
    assert.deepEqual(normalizeAccountLabel({ id: '4', accounts: null }), {
      id: '4',
      accounts: null,
    });
  });

  it('produces deterministic RFC-4122-shaped UUIDs distinguishing _out and _in seeds', () => {
    const out1 = toDeterministicUuid('offline_tr_abc_out');
    const out2 = toDeterministicUuid('offline_tr_abc_out');
    const in1 = toDeterministicUuid('offline_tr_abc_in');
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    assert.match(out1, uuidRe);
    assert.match(in1, uuidRe);
    assert.equal(out1, out2);
    assert.notEqual(out1, in1);
  });

  it('sanitizes search input by trimming, escaping wildcards/backslashes, and capping at 50 chars', () => {
    assert.equal(sanitizeSearch(undefined), null);
    assert.equal(sanitizeSearch('   '), null);
    assert.equal(sanitizeSearch('  coffee_100% \\latte  '), 'coffee\\_100\\% \\\\latte');
    assert.equal(sanitizeSearch('a'.repeat(80))?.length, 50);
  });
});
```

- [x] **Step 2: Run test to verify failure**

Run: `npx tsx --test src/lib/__tests__/query-helpers.test.ts`  
Expected: FAIL (`Cannot find module '@/lib/transactions/query-helpers'`).

- [x] **Step 3: Create `src/lib/transactions/query-helpers.ts`**

```ts
import { createHash } from 'node:crypto';
import { formatAccountDisplayName } from '@/lib/accounts/account-label';

export function normalizeAccountLabel<T>(row: T): T {
  const rec = row as {
    accounts?:
      | { name?: string; deleted_at?: string | null }
      | Array<{ name?: string; deleted_at?: string | null }>
      | null;
  };
  const acc = rec.accounts;
  if (!acc) return row;
  const format = (a: { name?: string; deleted_at?: string | null }) =>
    a.name ? { ...a, name: formatAccountDisplayName(a.name, a.deleted_at) } : a;
  return {
    ...row,
    accounts: Array.isArray(acc) ? acc.map(format) : format(acc),
  };
}

/** Generate deterministic RFC-compliant UUID from string seed (e.g. for offline transfer idempotency) */
export function toDeterministicUuid(input: string): string {
  const hash = createHash('sha256').update(input).digest('hex');
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    '4' + hash.slice(13, 16),
    ((parseInt(hash.slice(16, 18), 16) & 0x3f) | 0x80).toString(16) + hash.slice(18, 20),
    hash.slice(20, 32),
  ].join('-');
}

/** Sanitize user search for PostgREST ilike: escape % _ \ and limit length to prevent DoS */
export function sanitizeSearch(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().slice(0, 50);
  if (!trimmed) return null;
  return trimmed.replace(/[%_\\]/g, '\\$&');
}
```

- [x] **Step 4: Run test to verify pass**

Run: `npx tsx --test src/lib/__tests__/query-helpers.test.ts`  
Expected: PASS (`3` tests, `0` failures).

---

### Task 2: Extract `transaction-reads.ts`, Slim `transactions.ts` & Update Contract Test

**Files:**
- Create: `src/lib/transactions/transaction-reads.ts`
- Modify: `src/app/actions/transactions.ts` (`lines 1-416` -> `~175 LOC`)
- Modify: `src/lib/__tests__/capacitor-offline-contract.test.ts` (`lines 9, 31-41`)

**Interfaces:**
- Consumes: `normalizeAccountLabel`, `sanitizeSearch`, `toDeterministicUuid` from `./query-helpers`, `getJakartaMonthRange` from `@/lib/utils`.
- Produces: `getTransactionsInClient`, `getTransactionCountsInClient`, `getTransactionsForExportInClient`, `getTransactionByIdInClient`; unchanged public exports from `src/app/actions/transactions.ts`.

- [x] **Step 1: Create `src/lib/transactions/transaction-reads.ts`**

```ts
import type { createClient } from '@/lib/supabase/server';
import { getJakartaMonthRange } from '@/lib/utils';
import { normalizeAccountLabel, sanitizeSearch } from './query-helpers';

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

export async function getTransactionsInClient(
  supabase: SupabaseServerClient,
  userId: string,
  params: {
    page?: number;
    limit?: number;
    type?: 'income' | 'expense';
    search?: string;
    month?: number;
    year?: number;
  },
) {
  const { page = 1, limit = 20, type, search, month, year } = params;
  let query = supabase
    .from('transactions')
    .select(
      `
      id, type, amount, note, transaction_date, is_settled, created_at,
      categories ( id, name, icon, color, scope ),
      accounts ( id, name, deleted_at )
    `,
      { count: 'exact' },
    )
    .eq('user_id', userId)
    .is('deleted_at', null)
    .order('transaction_date', { ascending: false })
    .order('created_at', { ascending: false })
    .range((page - 1) * limit, page * limit - 1);

  if (type) query = query.eq('type', type);
  const safeSearch = sanitizeSearch(search);
  if (safeSearch) query = query.ilike('note', `%${safeSearch}%`);
  if (month && year) {
    const { startDate, endDate } = getJakartaMonthRange(month, year);
    query = query.gte('transaction_date', startDate).lte('transaction_date', endDate);
  }

  const { data, count, error } = await query;
  if (error) throw error;

  return {
    transactions: (data ?? []).map(normalizeAccountLabel),
    total: count ?? 0,
    hasMore: (count ?? 0) > page * limit,
  };
}

export async function getTransactionCountsInClient(
  supabase: SupabaseServerClient,
  userId: string,
  search?: string,
  month?: number,
  year?: number,
) {
  const buildQuery = (type: 'income' | 'expense') => {
    let q = supabase
      .from('transactions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .is('deleted_at', null)
      .eq('type', type);
    const safeSearch = sanitizeSearch(search);
    if (safeSearch) q = q.ilike('note', `%${safeSearch}%`);
    if (month && year) {
      const { startDate, endDate } = getJakartaMonthRange(month, year);
      q = q.gte('transaction_date', startDate).lte('transaction_date', endDate);
    }
    return q;
  };

  const [{ count: incomeCount }, { count: expenseCount }] = await Promise.all([
    buildQuery('income'),
    buildQuery('expense'),
  ]);

  return {
    all: (incomeCount ?? 0) + (expenseCount ?? 0),
    income: incomeCount ?? 0,
    expense: expenseCount ?? 0,
  };
}

export async function getTransactionsForExportInClient(
  supabase: SupabaseServerClient,
  userId: string,
  params: {
    month?: number;
    year?: number;
    type?: 'income' | 'expense';
    search?: string;
  },
) {
  const { month, year, type, search } = params;
  let query = supabase
    .from('transactions')
    .select(
      `
      id, type, amount, note, transaction_date,
      categories ( name ),
      accounts ( name, deleted_at )
    `,
    )
    .eq('user_id', userId)
    .is('deleted_at', null)
    .order('transaction_date', { ascending: false })
    .order('created_at', { ascending: false });

  if (type) query = query.eq('type', type);
  const safeSearch = sanitizeSearch(search);
  if (safeSearch) query = query.ilike('note', `%${safeSearch}%`);
  if (month && year) {
    const { startDate, endDate } = getJakartaMonthRange(month, year);
    query = query.gte('transaction_date', startDate).lte('transaction_date', endDate);
  }

  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map(normalizeAccountLabel);
}

export async function getTransactionByIdInClient(
  supabase: SupabaseServerClient,
  userId: string,
  id: string,
) {
  const { data, error } = await supabase
    .from('transactions')
    .select(
      'id, type, amount, note, transaction_date, is_settled, category_id, account_id, accounts ( id, name, deleted_at )',
    )
    .eq('id', id)
    .eq('user_id', userId)
    .is('deleted_at', null)
    .single();

  if (error) throw error;
  return data;
}
```

- [x] **Step 2: Slim `src/app/actions/transactions.ts` to thin `"use server"` coordinator**

```ts
"use server";

import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import type { FinancialHealthResult } from "@/lib/financial-health";
import {
  createTransactionSchema,
  createTransferSchema,
} from "@/lib/validations/transaction";
import { withAuthDb } from "@/lib/db/auth-db";
import { getMonthFinancialHealthInTx } from "@/lib/db/health-analytics";
import { getMonthlyCashflowInTx } from "@/lib/db/monthly-summary";
import {
  createTransactionInTx,
  deleteTransactionInTx,
  settleTransactionInTx,
} from "@/lib/transactions/tx-writes";
import {
  createTransferAtomic,
  updateTransactionAtomic,
} from "@/lib/transactions/ledger-rpcs";
import { toDeterministicUuid } from "@/lib/transactions/query-helpers";
import {
  getTransactionByIdInClient,
  getTransactionCountsInClient,
  getTransactionsForExportInClient,
  getTransactionsInClient,
} from "@/lib/transactions/transaction-reads";
import { getJakartaMonthRange } from "@/lib/utils";

export type { FinancialHealthResult };

async function requireAuth() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  return { supabase, user };
}

export async function getTransactions(params: {
  page?: number;
  limit?: number;
  type?: "income" | "expense";
  search?: string;
  month?: number;
  year?: number;
}) {
  const { supabase, user } = await requireAuth();
  return getTransactionsInClient(supabase, user.id, params);
}

export async function getMonthSummary(month: number, year: number) {
  const { user } = await requireAuth();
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
  const { user } = await requireAuth();
  return withAuthDb(user.id, (tx) =>
    getMonthFinancialHealthInTx(tx, user.id, month, year),
  );
}

export async function getTransactionCounts(
  search?: string,
  month?: number,
  year?: number,
) {
  const { supabase, user } = await requireAuth();
  return getTransactionCountsInClient(supabase, user.id, search, month, year);
}

export async function getMonthOverview({
  month,
  year,
  search,
}: {
  month: number;
  year: number;
  search?: string;
}) {
  const [summary, health, counts] = await Promise.all([
    getMonthSummary(month, year),
    getMonthFinancialHealth(month, year),
    getTransactionCounts(search, month, year),
  ]);
  return { summary, health, counts };
}

export async function getTransactionsForExport(params: {
  month?: number;
  year?: number;
  type?: "income" | "expense";
  search?: string;
}) {
  const { supabase, user } = await requireAuth();
  return getTransactionsForExportInClient(supabase, user.id, params);
}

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
  const { user } = await requireAuth();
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
  const { user } = await requireAuth();
  const result = await withAuthDb(user.id, (tx) =>
    settleTransactionInTx(tx, user.id, id),
  );
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/accounts");
  return result;
}

export async function updateTransaction(
  id: string,
  formData: {
    type: "income" | "expense";
    amount: number;
    category_id: string;
    account_id: string;
    transaction_date: string;
    note?: string;
    is_settled?: boolean;
  },
) {
  const { supabase } = await requireAuth();
  const parsed = createTransactionSchema.safeParse(formData);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message || "Invalid input");
  }
  const valid = parsed.data;
  await updateTransactionAtomic(supabase, {
    transactionId: id,
    type: valid.type,
    amount: valid.amount,
    categoryId: valid.category_id,
    accountId: valid.account_id,
    transactionDate: valid.transaction_date,
    note: valid.note,
    isSettled: valid.is_settled,
  });
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/accounts");
}

export async function getTransactionById(id: string) {
  const { supabase, user } = await requireAuth();
  return getTransactionByIdInClient(supabase, user.id, id);
}

export async function deleteTransaction(id: string) {
  const { user } = await requireAuth();
  await withAuthDb(user.id, (tx) => deleteTransactionInTx(tx, user.id, id));
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/accounts");
}

export async function createTransfer(formData: {
  id?: string;
  from_account_id: string;
  to_account_id: string;
  amount: number;
  transaction_date: string;
  note?: string;
}) {
  const { supabase } = await requireAuth();
  const parsed = createTransferSchema.safeParse(formData);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message || "Invalid transfer input");
  }
  const valid = parsed.data;
  await createTransferAtomic(supabase, {
    fromAccountId: valid.from_account_id,
    toAccountId: valid.to_account_id,
    amount: valid.amount,
    transactionDate: valid.transaction_date,
    note: valid.note,
    outTxId: valid.id ? toDeterministicUuid(`${valid.id}_out`) : undefined,
    inTxId: valid.id ? toDeterministicUuid(`${valid.id}_in`) : undefined,
  });
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/accounts");
  revalidatePath("/budgets");
  return { success: true, id: valid.id };
}
```

- [x] **Step 3: Update `src/lib/__tests__/capacitor-offline-contract.test.ts` to inspect `transaction-reads.ts`**

Replace `TRANSACTIONS_ACTION_PATH` and the slice markers in the third test:
```ts
const TRANSACTION_READS_PATH = path.resolve(ROOT, 'src/lib/transactions/transaction-reads.ts');
```
```ts
  it('removes legacy is_settled/scope column fallback from getTransactions while keeping error throw', () => {
    const src = fs.readFileSync(TRANSACTION_READS_PATH, 'utf-8');
    const start = src.indexOf('export async function getTransactionsInClient(');
    const end = src.indexOf('export async function getTransactionCountsInClient(');
    const fnBlock = src.slice(start, end);

    assert.equal(fnBlock.includes('PGRST204'), false);
    assert.equal(fnBlock.includes('42703'), false);
    assert.equal(fnBlock.includes('fallbackQuery'), false);
    assert.match(fnBlock, /if\s*\(\s*error\s*\)\s*throw\s+error\s*;/);
  });
```

- [x] **Step 4: Run targeted tests**

Run: `npx tsx --test src/lib/__tests__/query-helpers.test.ts src/lib/__tests__/capacitor-offline-contract.test.ts`  
Expected: PASS (`6` tests, `0` failures).

---

### Task 3: Promote `drift-check.ts` Enforcement, Run Full Gates & Sync Docs

**Files:**
- Modify: `scripts/drift-check.ts` (`COORDINATOR_FILES`)
- Modify: `docs/architecture-system-invariants.md`, `docs/SESSION_STATE.md`, `CHANGELOG.md`

- [x] **Step 1: Register new helpers & promote `transactions.ts` to `hardFail: true` in `scripts/drift-check.ts`**

Add right next to `src/lib/transactions/tx-writes.ts`:
```ts
  { file: "src/lib/transactions/query-helpers.ts", hardFail: true },
  { file: "src/lib/transactions/transaction-reads.ts", hardFail: true },
  { file: "src/app/actions/transactions.ts", hardFail: true },
```
And delete the old `{ file: "src/app/actions/transactions.ts", hardFail: false },` line under tracked legacy god-files.

- [x] **Step 2: Run full verification gates**

```bash
npm run drift:check
npm test
npm run lint
npm run build:check
npm run build
```
Expected: `drift:check` `✅ No drift detected` with **only 2** legacy warnings left (`dashboard-client.tsx`, `accounts-client.tsx`); `npm test` `0` failures (`3` env-gated skips); `lint` `0` errors; `build:check` `0` errors; `build` `exit 0`.

- [x] **Step 3: Sync `docs/architecture-system-invariants.md`, `docs/SESSION_STATE.md`, and `CHANGELOG.md`, then commit**

Move `src/app/actions/transactions.ts` from the god-file list to the extracted `<= 250 LOC` line in `docs/architecture-system-invariants.md`. Commit with trailers:
```text
Spec: docs/superpowers/specs/2026-12-22-split-transactions-actions-design.md
Plan: docs/superpowers/plans/2026-12-22-split-transactions-actions.md
```

