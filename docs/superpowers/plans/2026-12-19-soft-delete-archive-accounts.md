# Consistent Soft-Delete (`deleted_at`) & Archive-Only Account Deletion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Standardize `deleted_at` soft-deletes across `accounts`, `budgets`, and `recurring_bills`, archive deleted accounts atomically (soft-deleting linked active `recurring_bills` while preserving historical `transactions`), reconcile existing transactions on owned archived accounts via migration `0013` + `tx-writes.ts`, display `(Archived)` labels in history/edit UI, and make `getRecurringBills()` throw on DB error.

**Architecture:** Add a backwards-compatible SQL migration `0013_archived_account_ledger_support.sql` replacing `update_transaction` with the narrow `v_old_tx.account_id` exception, extract `account-label.ts` and `delete-account-tx.ts` (`<= 250 LOC` each) under `src/lib/accounts/`, relax `isNull(accounts.deletedAt)` strictly on existing-tx balance updates in `tx-writes.ts`, standardize `.is("deleted_at", null)` + soft-deletes in `accounts.ts`, `budgets.ts`, and `recurring.ts`, and apply `formatAccountDisplayName` server-side across read mappers plus an archived `<option>` in `transactions/[id]/edit/page.tsx`.

**Tech Stack:** TypeScript 5.x (strict), Next.js 16.3.1 (App Router), PostgreSQL / Supabase (`@supabase/ssr`, `SECURITY DEFINER` SQL RPCs), Drizzle ORM `withAuthDb` (`:6543`), Node.js native test runner (`tsx --test`, zero new dependencies).

**Spec:** [2026-12-19-soft-delete-archive-accounts-design.md](../specs/2026-12-19-soft-delete-archive-accounts-design.md)  
**ADR:** [ADR-0004](../../adr/0004-soft-delete-archive-accounts.md)  
**Handover:** [2026-12-19-soft-delete-archive-accounts.md](../../handovers/2026-12-19-soft-delete-archive-accounts.md)

## Global Constraints

- Zero new entries in `package.json` `dependencies` or `devDependencies`.
- Every new helper file must stay `<= 250 LOC` and be registered in `scripts/drift-check.ts` with `hardFail: true`.
- Strict TypeScript (`tsc --noEmit` 0 errors, no `any` types).
- Never accept `p_user_id` in `0013_archived_account_ledger_support.sql`; preserve `SECURITY DEFINER`, `SET search_path = ''`, `auth.uid()`, `'NaN'::numeric` guard, `REVOKE ALL` from `PUBLIC`/`anon`/`service_role`, and `GRANT EXECUTE` strictly to `authenticated`.
- Never allow new writes (`createTransaction`, `createTransfer`, `adjustAccountBalance`, `payRecurringBill`, `assertAccountOwnership`, or moving a transaction *into* another archived account) to target `accounts.deleted_at IS NOT NULL`.
- Do not modify `src/lib/db/schema.ts`, `src/lib/validations/`, or `0001`–`0012` migrations.
- No Trash/Restore UI, no `P1-1` Zod refactor, no `P2-1` client float math refactor.

---

### Task 1: SQL Migration `0013_archived_account_ledger_support.sql` & Contract Test

**Files:**
- Create: `supabase/migrations/0013_archived_account_ledger_support.sql`
- Test: `src/lib/__tests__/archived-account-migration.test.ts`

**Interfaces:**
- Produces: Backwards-compatible replacement for `public.update_transaction(UUID, TEXT, NUMERIC, UUID, UUID, DATE, TEXT, BOOLEAN)` allowing `v_old_tx.account_id` even when `deleted_at IS NOT NULL`, while still requiring `deleted_at IS NULL` when reassigning to a *different* `p_account_id`.

- [x] **Step 1: Write failing migration contract test in `src/lib/__tests__/archived-account-migration.test.ts`**

```ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const MIGRATION_PATH = path.resolve(
  process.cwd(),
  'supabase/migrations/0013_archived_account_ledger_support.sql',
);

function readNormalizedSql(): string {
  const rawSql = fs.readFileSync(MIGRATION_PATH, 'utf-8');
  return rawSql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

describe('0013_archived_account_ledger_support migration contract', () => {
  it('replaces update_transaction with identical signature and zero p_user_id', () => {
    const sql = readNormalizedSql();
    assert.match(
      sql,
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.update_transaction\s*\(\s*p_transaction_id\s+UUID\s*,\s*p_type\s+TEXT\s*,\s*p_amount\s+NUMERIC\s*,\s*p_category_id\s+UUID\s*,\s*p_account_id\s+UUID\s*,\s*p_transaction_date\s+DATE\s*,\s*p_note\s+TEXT\s+DEFAULT\s+NULL\s*,\s*p_is_settled\s+BOOLEAN\s+DEFAULT\s+NULL\s*\)/i,
    );
    assert.equal(/\bp_user_id\b/i.test(sql), false);
  });

  it('preserves ADR-0001 security hardening and grants', () => {
    const sql = readNormalizedSql();
    assert.match(sql, /SECURITY\s+DEFINER/i);
    assert.match(sql, /SET\s+search_path\s*=\s*''/i);
    assert.match(sql, /auth\.uid\(\)/i);
    assert.match(sql, /'NaN'::numeric/i);
    assert.match(sql, /FOR\s+UPDATE/i);
    const sig =
      'public\\.update_transaction\\s*\\(\\s*UUID\\s*,\\s*TEXT\\s*,\\s*NUMERIC\\s*,\\s*UUID\\s*,\\s*UUID\\s*,\\s*DATE\\s*,\\s*TEXT\\s*,\\s*BOOLEAN\\s*\\)';
    assert.match(sql, new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+${sig}\\s+FROM\\s+PUBLIC\\s*;`, 'i'));
    assert.match(sql, new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+${sig}\\s+FROM\\s+anon\\s*;`, 'i'));
    assert.match(sql, new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+${sig}\\s+FROM\\s+service_role\\s*;`, 'i'));
    assert.match(sql, new RegExp(`GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+${sig}\\s+TO\\s+authenticated\\s*;`, 'i'));
  });

  it('allows keeping/reversing v_old_tx.account_id when archived while blocking moving into a different archived account', () => {
    const sql = readNormalizedSql();
    assert.match(sql, /\(\s*deleted_at\s+IS\s+NULL\s+OR\s+id\s*=\s*v_old_tx\.account_id\s*\)/i);
    assert.match(sql, /\(\s*deleted_at\s+IS\s+NULL\s+OR\s+p_account_id\s*=\s*v_old_tx\.account_id\s*\)/i);
    // New-account update branch must still enforce deleted_at IS NULL
    assert.match(
      sql,
      /IF\s+v_new_settled\s+THEN[\s\S]*?WHERE\s+id\s*=\s*p_account_id[\s\S]*?AND\s+user_id\s*=\s*v_user_id[\s\S]*?AND\s+deleted_at\s+IS\s+NULL/i,
    );
  });
});
```

- [x] **Step 2: Run test to verify failure**

Run: `npx tsx --test src/lib/__tests__/archived-account-migration.test.ts`  
Expected: FAIL (`ENOENT` missing `0013_archived_account_ledger_support.sql`).

- [x] **Step 3: Create `supabase/migrations/0013_archived_account_ledger_support.sql`**

```sql
-- Migration 0013: Allow update_transaction to keep or reverse balance on the
-- transaction's own archived account (owned by auth.uid()), while still
-- blocking reassignment into a different archived account.

CREATE OR REPLACE FUNCTION public.update_transaction(
  p_transaction_id UUID,
  p_type TEXT,
  p_amount NUMERIC,
  p_category_id UUID,
  p_account_id UUID,
  p_transaction_date DATE,
  p_note TEXT DEFAULT NULL,
  p_is_settled BOOLEAN DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID;
  v_old_tx RECORD;
  v_old_settled BOOLEAN;
  v_new_settled BOOLEAN;
  v_reverse_delta NUMERIC;
  v_new_delta NUMERIC;
  v_net_delta NUMERIC;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_transaction_id IS NULL THEN
    RAISE EXCEPTION 'Invalid transaction ID';
  END IF;

  IF p_type NOT IN ('income', 'expense') THEN
    RAISE EXCEPTION 'Invalid transaction type';
  END IF;

  IF p_amount IS NULL OR p_amount = 'NaN'::numeric OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be greater than 0';
  END IF;

  IF p_transaction_date IS NULL THEN
    RAISE EXCEPTION 'Transaction date is required';
  END IF;

  SELECT type, amount, account_id, is_settled
  INTO v_old_tx
  FROM public.transactions
  WHERE id = p_transaction_id
    AND user_id = v_user_id
    AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction not found';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.categories
    WHERE id = p_category_id
      AND (user_id IS NULL OR user_id = v_user_id OR is_default = true)
  ) THEN
    RAISE EXCEPTION 'Category not found or access denied';
  END IF;

  -- Lock involved account(s) in deterministic UUID order to prevent deadlocks.
  -- Allow the transaction's already-linked account even if archived.
  PERFORM 1
  FROM public.accounts
  WHERE id IN (v_old_tx.account_id, p_account_id)
    AND user_id = v_user_id
    AND (deleted_at IS NULL OR id = v_old_tx.account_id)
  ORDER BY id
  FOR UPDATE;

  -- Block assigning a transaction to a DIFFERENT archived account.
  IF NOT EXISTS (
    SELECT 1
    FROM public.accounts
    WHERE id = p_account_id
      AND user_id = v_user_id
      AND (deleted_at IS NULL OR p_account_id = v_old_tx.account_id)
  ) THEN
    RAISE EXCEPTION 'Account not found or access denied';
  END IF;

  v_old_settled := COALESCE(v_old_tx.is_settled, true);
  v_new_settled := COALESCE(p_is_settled, v_old_settled);

  v_reverse_delta := CASE
    WHEN v_old_tx.type = 'income' THEN -v_old_tx.amount
    ELSE v_old_tx.amount
  END;
  v_new_delta := CASE
    WHEN p_type = 'income' THEN p_amount
    ELSE -p_amount
  END;

  IF v_old_tx.account_id = p_account_id THEN
    v_net_delta := (CASE WHEN v_old_settled THEN v_reverse_delta ELSE 0 END)
                 + (CASE WHEN v_new_settled THEN v_new_delta ELSE 0 END);
    IF v_net_delta <> 0 OR v_old_settled OR v_new_settled THEN
      UPDATE public.accounts
      SET balance = balance + v_net_delta
      WHERE id = p_account_id
        AND user_id = v_user_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Account not found or access denied';
      END IF;
    END IF;
  ELSE
    IF v_old_settled THEN
      UPDATE public.accounts
      SET balance = balance + v_reverse_delta
      WHERE id = v_old_tx.account_id
        AND user_id = v_user_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Account not found or access denied';
      END IF;
    END IF;

    IF v_new_settled THEN
      UPDATE public.accounts
      SET balance = balance + v_new_delta
      WHERE id = p_account_id
        AND user_id = v_user_id
        AND deleted_at IS NULL;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Account not found or access denied';
      END IF;
    END IF;
  END IF;

  UPDATE public.transactions
  SET type = p_type,
      amount = p_amount,
      category_id = p_category_id,
      account_id = p_account_id,
      transaction_date = p_transaction_date,
      note = NULLIF(BTRIM(COALESCE(p_note, '')), ''),
      is_settled = v_new_settled,
      updated_at = now()
  WHERE id = p_transaction_id
    AND user_id = v_user_id
    AND deleted_at IS NULL;

  RETURN jsonb_build_object(
    'transaction_id', p_transaction_id,
    'is_settled', v_new_settled
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_transaction(UUID, TEXT, NUMERIC, UUID, UUID, DATE, TEXT, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_transaction(UUID, TEXT, NUMERIC, UUID, UUID, DATE, TEXT, BOOLEAN) FROM anon;
REVOKE ALL ON FUNCTION public.update_transaction(UUID, TEXT, NUMERIC, UUID, UUID, DATE, TEXT, BOOLEAN) FROM service_role;
GRANT EXECUTE ON FUNCTION public.update_transaction(UUID, TEXT, NUMERIC, UUID, UUID, DATE, TEXT, BOOLEAN) TO authenticated;
```

- [x] **Step 4: Run test to verify pass**

Run: `npx tsx --test src/lib/__tests__/archived-account-migration.test.ts`  
Expected: PASS (`3` tests, `0` failures).

---

### Task 2: Core Helpers (`account-label.ts`, `delete-account-tx.ts`) & `tx-writes.ts` Reconciliation

**Files:**
- Create: `src/lib/accounts/account-label.ts`
- Create: `src/lib/accounts/delete-account-tx.ts`
- Modify: `src/lib/transactions/tx-writes.ts` (`lines 152-167`, `206-221`)
- Test: `src/lib/__tests__/account-label.test.ts`
- Test: `src/lib/__tests__/delete-account-tx.test.ts`

**Interfaces:**
- Produces:
  - `formatAccountDisplayName(name: string, deletedAt?: string | Date | null): string`
  - `ArchiveAccountResult` & `deleteAccountInTx(tx: AuthDbTx, userId: string, accountId: string, now?: Date): Promise<ArchiveAccountResult>`
  - Updated `settleTransactionInTx` & `deleteTransactionInTx` allowing owned archived accounts on balance reconciliation (while `createTransactionInTx` stays unchanged and rejects archived accounts).

- [x] **Step 1: Write failing tests in `src/lib/__tests__/account-label.test.ts` and `src/lib/__tests__/delete-account-tx.test.ts`**

`src/lib/__tests__/account-label.test.ts`:
```ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatAccountDisplayName } from '@/lib/accounts/account-label';

describe('formatAccountDisplayName', () => {
  it('returns plain name when deletedAt is null or undefined', () => {
    assert.equal(formatAccountDisplayName('BCA', null), 'BCA');
    assert.equal(formatAccountDisplayName('Cash', undefined), 'Cash');
  });

  it('appends (Archived) when deletedAt is a string or Date', () => {
    assert.equal(formatAccountDisplayName('BCA', '2026-12-19T10:00:00.000Z'), 'BCA (Archived)');
    assert.equal(formatAccountDisplayName('GoPay', new Date('2026-12-19T10:00:00Z')), 'GoPay (Archived)');
  });
});
```

`src/lib/__tests__/delete-account-tx.test.ts`:
```ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deleteAccountInTx } from '@/lib/accounts/delete-account-tx';
import { accounts, recurringBills, transactions } from '@/lib/db/schema';
import type { AuthDbTx } from '@/lib/db/auth-db';

interface FakeDbConfig {
  activeAccounts: Array<{ id: string; balance: string }>;
  archivedBillIds?: string[];
  historicalTxCount?: number;
}

function makeFakeTx(config: FakeDbConfig) {
  const updates: Array<{ table: unknown; values: Record<string, unknown> }> = [];
  let selectCall = 0;

  const fake = {
    select: () => {
      const idx = selectCall++;
      return {
        from: (table: unknown) => ({
          where: () => {
            if (table === accounts && idx === 0) {
              return {
                orderBy: () => ({
                  for: async () => config.activeAccounts,
                }),
              };
            }
            if (table === transactions) {
              return Promise.resolve([{ count: config.historicalTxCount ?? 0 }]);
            }
            return Promise.resolve([]);
          },
        }),
      };
    },
    update: (table: unknown) => ({
      set: (values: Record<string, unknown>) => {
        updates.push({ table, values });
        return {
          where: () =>
            Object.assign(Promise.resolve([]), {
              returning: async () =>
                table === recurringBills ? (config.archivedBillIds ?? []).map((id) => ({ id })) : [],
            }),
        };
      },
    }),
  };

  return { tx: fake as unknown as AuthDbTx, updates };
}

describe('deleteAccountInTx', () => {
  it('archives target account + active recurring bills without touching transactions', async () => {
    const now = new Date('2026-12-19T12:00:00.000Z');
    const { tx, updates } = makeFakeTx({
      activeAccounts: [
        { id: 'acc-1', balance: '250000.50' },
        { id: 'acc-2', balance: '100000.00' },
      ],
      archivedBillIds: ['bill-1', 'bill-2'],
      historicalTxCount: 14,
    });

    const res = await deleteAccountInTx(tx, 'user-1', 'acc-1', now);
    assert.deepEqual(res, {
      archivedBalance: 250000.5,
      archivedRecurringCount: 2,
      historicalTxCount: 14,
    });
    assert.equal(updates.length, 2);
    assert.equal(updates[0].table, accounts);
    assert.equal(updates[0].values.deletedAt, now);
    assert.equal(updates[1].table, recurringBills);
    assert.equal(updates[1].values.deletedAt, now);
    assert.equal(updates[1].values.updatedAt, now);
  });

  it('rejects deleting when only one active account remains', async () => {
    const { tx, updates } = makeFakeTx({
      activeAccounts: [{ id: 'acc-1', balance: '0.00' }],
    });
    await assert.rejects(() => deleteAccountInTx(tx, 'user-1', 'acc-1'), /at least one account/i);
    assert.equal(updates.length, 0);
  });

  it('rejects deleting an account that is missing or already archived', async () => {
    const { tx, updates } = makeFakeTx({
      activeAccounts: [
        { id: 'acc-1', balance: '0.00' },
        { id: 'acc-2', balance: '0.00' },
      ],
    });
    await assert.rejects(() => deleteAccountInTx(tx, 'user-1', 'acc-missing'), /Account not found/i);
    assert.equal(updates.length, 0);
  });
});
```

- [x] **Step 2: Run tests to verify failure**

Run: `npx tsx --test src/lib/__tests__/account-label.test.ts src/lib/__tests__/delete-account-tx.test.ts`  
Expected: FAIL (`Cannot find module`).

- [x] **Step 3: Create `src/lib/accounts/account-label.ts`, `src/lib/accounts/delete-account-tx.ts`, and update `src/lib/transactions/tx-writes.ts`**

`src/lib/accounts/account-label.ts`:
```ts
/** Formats an account name for display, appending `(Archived)` when soft-deleted. */
export function formatAccountDisplayName(
  name: string,
  deletedAt?: string | Date | null,
): string {
  return deletedAt ? `${name} (Archived)` : name;
}
```

`src/lib/accounts/delete-account-tx.ts`:
```ts
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { AuthDbTx } from '@/lib/db/auth-db';
import { accounts, recurringBills, transactions } from '@/lib/db/schema';
import { fromCents, toCents } from '@/lib/utils';

export interface ArchiveAccountResult {
  archivedBalance: number;
  archivedRecurringCount: number;
  historicalTxCount: number;
}

/**
 * Archives an account and soft-deletes its active recurring bills in one tx,
 * keeping historical transactions visible (`ADR-0004`, Option B).
 */
export async function deleteAccountInTx(
  tx: AuthDbTx,
  userId: string,
  accountId: string,
  now: Date = new Date(),
): Promise<ArchiveAccountResult> {
  const activeAccounts = await tx
    .select({ id: accounts.id, balance: accounts.balance })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), isNull(accounts.deletedAt)))
    .orderBy(asc(accounts.id))
    .for('update');

  const target = activeAccounts.find((a) => a.id === accountId);
  if (!target) {
    throw new Error('Account not found');
  }
  if (activeAccounts.length <= 1) {
    throw new Error('You must have at least one account');
  }

  await tx
    .update(accounts)
    .set({ deletedAt: now })
    .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId), isNull(accounts.deletedAt)));

  const archivedBills = await tx
    .update(recurringBills)
    .set({ deletedAt: now, updatedAt: now })
    .where(
      and(
        eq(recurringBills.accountId, accountId),
        eq(recurringBills.userId, userId),
        isNull(recurringBills.deletedAt),
      ),
    )
    .returning({ id: recurringBills.id });

  const [txCountRow] = await tx
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, accountId),
        eq(transactions.userId, userId),
        isNull(transactions.deletedAt),
      ),
    );

  return {
    archivedBalance: Number(fromCents(toCents(target.balance))),
    archivedRecurringCount: archivedBills.length,
    historicalTxCount: txCountRow?.count ?? 0,
  };
}
```

In `src/lib/transactions/tx-writes.ts`:
- `settleTransactionInTx` (`lines 155–161`): remove `isNull(accounts.deletedAt),` so settling an existing transaction on an owned archived wallet succeeds.
- `deleteTransactionInTx` (`lines 209–215`): remove `isNull(accounts.deletedAt),` so deleting an existing transaction on an owned archived wallet succeeds.
- `createTransactionInTx`: **do not change** (must keep `isNull(accounts.deletedAt)`).

- [x] **Step 4: Run tests to verify pass**

Run: `npx tsx --test src/lib/__tests__/account-label.test.ts src/lib/__tests__/delete-account-tx.test.ts src/lib/__tests__/drizzle-writes.test.ts`  
Expected: PASS (`0` failures).

*(Also add `src/lib/__tests__/tx-writes-archived.test.ts` asserting `settleTransactionInTx` and `deleteTransactionInTx` update `accounts` by `(id, user_id)` without requiring `deleted_at IS NULL`, while `createTransactionInTx` still checks `isNull(accounts.deletedAt)`.)*

```ts
// src/lib/__tests__/tx-writes-archived.test.ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const TX_WRITES_PATH = path.resolve(process.cwd(), 'src/lib/transactions/tx-writes.ts');

describe('tx-writes archived account reconciliation boundaries', () => {
  it('keeps isNull(accounts.deletedAt) in createTransactionInTx and relaxes it only in settle/delete account updates', () => {
    const src = fs.readFileSync(TX_WRITES_PATH, 'utf-8');
    const createBlock = src.slice(src.indexOf('export async function createTransactionInTx'), src.indexOf('export async function settleTransactionInTx'));
    const settleBlock = src.slice(src.indexOf('export async function settleTransactionInTx'), src.indexOf('export async function deleteTransactionInTx'));
    const deleteBlock = src.slice(src.indexOf('export async function deleteTransactionInTx'));

    assert.equal((createBlock.match(/isNull\(accounts\.deletedAt\)/g) ?? []).length >= 2, true);
    assert.match(settleBlock, /isNull\(transactions\.deletedAt\)/);
    assert.equal(/isNull\(accounts\.deletedAt\)/.test(settleBlock), false);
    assert.match(deleteBlock, /isNull\(transactions\.deletedAt\)/);
    assert.equal(/isNull\(accounts\.deletedAt\)/.test(deleteBlock), false);
  });
});
```

---

### Task 3: Server Actions Soft-Delete & `deleted_at IS NULL` Consistency

**Files:**
- Modify: `src/app/actions/accounts.ts` (`lines 9-12, 89-95, 100-156`)
- Modify: `src/app/actions/budgets.ts` (`lines 198-233`)
- Modify: `src/app/actions/recurring.ts` (`lines 28-40, 68-90, 151-189`)

- [x] **Step 1: Update `src/app/actions/accounts.ts`**

1. Import `{ deleteAccountInTx } from "@/lib/accounts/delete-account-tx";`
2. In `updateAccount` (`lines 89–94`), append `.is("deleted_at", null)`.
3. Replace `deleteAccount` body (`lines 100–135`) with:
   ```ts
   export async function deleteAccount(id: string) {
     const supabase = await createClient();
     const {
       data: { user },
     } = await supabase.auth.getUser();
     if (!user) throw new Error("Not authenticated");

     const result = await withAuthDb(user.id, (tx) =>
       deleteAccountInTx(tx, user.id, id),
     );

     revalidatePath("/accounts");
     revalidatePath("/");
     revalidatePath("/transactions");
     revalidatePath("/recurring");
     return result;
   }
   ```
4. In `reorderAccounts` (`lines 144–150`), append `.is("deleted_at", null)`.

- [x] **Step 2: Update `src/app/actions/budgets.ts`**

1. In `updateBudget` (`lines 198–209`), append `.is("deleted_at", null)`.
2. In `deleteBudget` (`lines 224–229`), replace `.delete()` with:
   ```ts
   const { error } = await supabase
     .from("budgets")
     .update({ deleted_at: new Date().toISOString() })
     .eq("id", id)
     .eq("user_id", user.id)
     .is("deleted_at", null);
   ```

- [x] **Step 3: Update `src/app/actions/recurring.ts`**

1. In `assertAccountOwnership` (`lines 33–39`), append `.is('deleted_at', null)`.
2. In `getRecurringBills` (`lines 68–89`):
   - Add `.is('deleted_at', null)` before `.order('next_due_date', { ascending: true })`.
   - Replace `if (error) { console.warn(...); return []; }` with `if (error) throw error;`.
3. In `updateRecurringBill` (`lines 151–166`), append `.is('deleted_at', null)`.
4. In `deleteRecurringBill` (`lines 179–184`), replace `.delete()` with:
   ```ts
   const { error } = await supabase
     .from('recurring_bills')
     .update({ deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
     .eq('id', id)
     .eq('user_id', user.id)
     .is('deleted_at', null);
   ```

- [x] **Step 4: Verify no physical `.delete()` remains in `accounts.ts`, `budgets.ts`, or `recurring.ts`**

Run: `grep -rn "\.delete(" src/app/actions/accounts.ts src/app/actions/budgets.ts src/app/actions/recurring.ts || echo "clean"`  
Expected: `clean`.

---

### Task 4: `(Archived)` Labels, Edit-Page Safety & Account Delete Warning

**Files:**
- Modify: `src/app/actions/transactions.ts` (`getTransactions` `lines 65-141`, `getTransactionsForExport` `lines 248-275`, `getTransactionById` `lines 366-383`)
- Modify: `src/lib/db/dashboard-queries.ts` (`line 166`)
- Modify: `src/lib/db/dashboard-formatters.ts` (`lines 104-142`)
- Modify: `src/lib/db/budget-analytics.ts` (`lines 132-167`)
- Modify: `src/app/(main)/transactions/[id]/edit/page.tsx` (`lines 18, 66, 80-106, 372-384`)
- Modify: `src/components/accounts-client.tsx` (`lines 715-720`)

- [x] **Step 1: Apply `formatAccountDisplayName` in `src/app/actions/transactions.ts`**

Import `{ formatAccountDisplayName } from "@/lib/accounts/account-label";` and add a local helper:
```ts
function normalizeAccountLabel<T>(row: T): T {
  const rec = row as { accounts?: { name?: string; deleted_at?: string | null } | Array<{ name?: string; deleted_at?: string | null }> | null };
  const acc = rec.accounts;
  if (!acc) return row;
  const format = (a: { name?: string; deleted_at?: string | null }) =>
    a.name ? { ...a, name: formatAccountDisplayName(a.name, a.deleted_at) } : a;
  return {
    ...row,
    accounts: Array.isArray(acc) ? acc.map(format) : format(acc),
  };
}
```
- In `getTransactions` primary select (`line 71`), select `accounts ( id, name, deleted_at )` and return `transactions: (data ?? []).map(normalizeAccountLabel)`.
- In `getTransactionsForExport` (`line 254`), select `accounts ( name, deleted_at )` and return `(data ?? []).map(normalizeAccountLabel)`.
- In `getTransactionById` (`line 375`), select `"id, type, amount, note, transaction_date, is_settled, category_id, account_id, accounts ( id, name, deleted_at )"`.

- [x] **Step 2: Apply `formatAccountDisplayName` in `dashboard-queries.ts`, `dashboard-formatters.ts`, and `budget-analytics.ts`**

- `src/lib/db/dashboard-queries.ts`: add `accDeletedAt: accounts.deletedAt,` right after `accName: accounts.name,` inside `recentTxRows` (`line 166`).
- `src/lib/db/dashboard-formatters.ts`: import `{ formatAccountDisplayName } from "@/lib/accounts/account-label";`, add `accDeletedAt: Date | string | null;` to `mapRecentTransactions` row type, and replace `name: r.accName` with `name: formatAccountDisplayName(r.accName, r.accDeletedAt)`.
- `src/lib/db/budget-analytics.ts`: import `{ formatAccountDisplayName } from "@/lib/accounts/account-label";`, add `accountDeletedAt: accounts.deletedAt,` right after `accountName: accounts.name,` (`line 139`), and map `accountName: t.accountName ? formatAccountDisplayName(t.accountName, t.accountDeletedAt) : undefined`.

- [x] **Step 3: Preserve archived wallet option in `src/app/(main)/transactions/[id]/edit/page.tsx`**

- Import `{ formatAccountDisplayName } from "@/lib/accounts/account-label";`.
- Add state: `const [archivedAccount, setArchivedAccount] = useState<{ id: string; name: string; deleted_at: string } | null>(null);`
- Inside `loadData()` when `transaction` is loaded:
  ```ts
  const rawAcc = Array.isArray(transaction.accounts)
    ? transaction.accounts[0]
    : transaction.accounts;
  if (
    rawAcc &&
    rawAcc.id &&
    rawAcc.name &&
    rawAcc.deleted_at &&
    !(accs as Account[]).some((a) => a.id === rawAcc.id)
  ) {
    setArchivedAccount({
      id: rawAcc.id,
      name: rawAcc.name,
      deleted_at: rawAcc.deleted_at,
    });
  } else {
    setArchivedAccount(null);
  }
  ```
- Inside the `<select>` (`lines 378–383`), render:
  ```tsx
  {archivedAccount && (
    <option value={archivedAccount.id}>
      {formatAccountDisplayName(archivedAccount.name, archivedAccount.deleted_at)}
    </option>
  )}
  ```

- [x] **Step 4: Update delete confirmation copy in `src/components/accounts-client.tsx`**

Replace lines `717–719`:
```tsx
<div className="space-y-1.5 text-center">
  <p className="text-sm text-red-600 font-medium">
    This wallet will be archived and its active recurring bills will be deleted.
  </p>
  <p className="text-xs text-gray-500">
    Past transactions will stay in your history labeled (Archived).
  </p>
  {selectedAccount && Number(selectedAccount.balance) !== 0 && (
    <p className="text-xs font-medium text-amber-700 bg-amber-50 rounded-lg px-3 py-1.5">
      Remaining balance ({formatCurrency(Number(selectedAccount.balance))}) will be removed from Total Balance.
    </p>
  )}
</div>
```

- [x] **Step 5: Run TypeScript check**

Run: `npm run build:check`  
Expected: `0` errors.

---

### Task 5: Drift Enforcement, Docs Sync & Full Verification

**Files:**
- Modify: `scripts/drift-check.ts` (`COORDINATOR_FILES`)
- Modify: `docs/SESSION_STATE.md`, `docs/audit-remaining-issues.md`, `CHANGELOG.md`

- [x] **Step 1: Register new helpers in `scripts/drift-check.ts` (`hardFail: true`)**

Add right after `src/lib/accounts/adjust-balance-tx.ts`:
```ts
  { file: "src/lib/accounts/account-label.ts", hardFail: true },
  { file: "src/lib/accounts/delete-account-tx.ts", hardFail: true },
```

- [x] **Step 2: Run all mandatory verification gates**

```bash
npm run drift:check
npm test
npm run lint
npm run build:check
npm run build
```
Expected: `drift:check` `✅ No drift detected`, `npm test` `0` failures (`3` env-gated skips in `rls.test.ts`), `lint` `0` errors, `build:check` `0` errors, `build` `exit 0`.

- [ ] **Step 3: Apply migration `0013` alongside deploy & update tracking docs**

- Apply `supabase/migrations/0013_archived_account_ledger_support.sql` via `npm run db:migrate` alongside Vercel deploy.
- Update `docs/SESSION_STATE.md`, `docs/audit-remaining-issues.md`, and `CHANGELOG.md`.
- Commit with trailers:
  ```text
  Spec: docs/superpowers/specs/2026-12-19-soft-delete-archive-accounts-design.md
  Plan: docs/superpowers/plans/2026-12-19-soft-delete-archive-accounts.md
  Refs: ADR-0004
  ```


