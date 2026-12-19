# Handover: Consistent Soft-Delete (`deleted_at`) & Archive-Only Account Deletion (`ADR-0004`)

- **Date:** 2026-12-19
- **Status:** Done Locally (Migration `0013` pending deploy)
- **ADR:** [ADR-0004](../adr/0004-soft-delete-archive-accounts.md)
- **Spec:** [2026-12-19-soft-delete-archive-accounts-design.md](../superpowers/specs/2026-12-19-soft-delete-archive-accounts-design.md)
- **Plan:** [2026-12-19-soft-delete-archive-accounts.md](../superpowers/plans/2026-12-19-soft-delete-archive-accounts.md)
- **Audit Item:** [audit-remaining-issues.md](../audit-remaining-issues.md) (`P1-2`)

---

## 1. Exact File Inventory & Purpose

### Create
- `supabase/migrations/0013_archived_account_ledger_support.sql` — Replaces `public.update_transaction` (same signature) to allow keeping/reversing `v_old_tx.account_id` when archived while blocking reassigning into a different archived account.
- `src/lib/accounts/account-label.ts` — Client-safe `formatAccountDisplayName(name, deletedAt)` helper (`<= 20 LOC`).
- `src/lib/accounts/delete-account-tx.ts` — Atomic `withAuthDb` helper archiving an account + soft-deleting its active `recurring_bills` while preserving `transactions` (`<= 90 LOC`).
- `src/lib/__tests__/archived-account-migration.test.ts` — Contract test for migration `0013` security & archived-account rules.
- `src/lib/__tests__/account-label.test.ts` — Unit test for `formatAccountDisplayName`.
- `src/lib/__tests__/delete-account-tx.test.ts` — Unit test for `deleteAccountInTx` (last-account lock, recurring cascade, tx preservation, missing account).
- `src/lib/__tests__/tx-writes-archived.test.ts` — Contract test verifying `isNull(accounts.deletedAt)` stays in `createTransactionInTx` and is relaxed only in `settleTransactionInTx` / `deleteTransactionInTx`.

### Modify
- `src/lib/transactions/tx-writes.ts` — Relax `isNull(accounts.deletedAt)` strictly on existing-tx balance updates in `settleTransactionInTx` (`155–161`) and `deleteTransactionInTx` (`209–215`).
- `src/app/actions/accounts.ts` — Rewire `deleteAccount` to `withAuthDb` + `deleteAccountInTx`; add `.is("deleted_at", null)` to `updateAccount` and `reorderAccounts`.
- `src/app/actions/budgets.ts` — Switch `deleteBudget` to soft-delete; add `.is("deleted_at", null)` to `updateBudget` and `deleteBudget`.
- `src/app/actions/recurring.ts` — Switch `deleteRecurringBill` to soft-delete; add `.is("deleted_at", null)` to `assertAccountOwnership`, `getRecurringBills`, `updateRecurringBill`, and `deleteRecurringBill`; throw DB error in `getRecurringBills`.
- `src/app/actions/transactions.ts` — Select `deleted_at` on `accounts` in `getTransactions`, `getTransactionsForExport`, and `getTransactionById`; apply `formatAccountDisplayName` on `getTransactions` and `getTransactionsForExport`.
- `src/lib/db/dashboard-queries.ts` — Add `accDeletedAt: accounts.deletedAt` in `recentTxRows` (`166`).
- `src/lib/db/dashboard-formatters.ts` — Format `accounts.name` via `formatAccountDisplayName` in `mapRecentTransactions`.
- `src/lib/db/budget-analytics.ts` — Select `accountDeletedAt: accounts.deletedAt` and format `accountName` via `formatAccountDisplayName`.
- `src/app/(main)/transactions/[id]/edit/page.tsx` — Keep archived account `<option>` visible in `<select>` when editing an old transaction.
- `src/components/accounts-client.tsx` — Update delete confirmation copy and warn when `balance !== 0`.
- `scripts/drift-check.ts` — Register `account-label.ts` and `delete-account-tx.ts` (`hardFail: true`).

---

## 2. Exact Current Code Snippets (Verbatim)

### `supabase/migrations/0012_transactional_ledger_rpcs.sql:365-382`
```sql
  -- Lock involved account(s) in deterministic UUID order to prevent deadlocks
  PERFORM 1
  FROM public.accounts
  WHERE id IN (v_old_tx.account_id, p_account_id)
    AND user_id = v_user_id
    AND deleted_at IS NULL
  ORDER BY id
  FOR UPDATE;

  IF NOT EXISTS (
    SELECT 1
    FROM public.accounts
    WHERE id = p_account_id
      AND user_id = v_user_id
      AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'Account not found or access denied';
  END IF;
```

### `src/lib/transactions/tx-writes.ts:152-167` & `206-221`
```ts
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
```
```ts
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
```

### `src/app/actions/accounts.ts:89-95`, `100-135`, `144-150`
```ts
  const { error } = await supabase
    .from("accounts")
    .update({ name: parsed.data.name, type: parsed.data.type })
    .eq("id", id)
    .eq("user_id", user.id);
```
```ts
  // Check if this is the last account
  const { data: accounts } = await supabase
    .from("accounts")
    .select("id")
    .eq("user_id", user.id)
    .is("deleted_at", null);

  if (accounts && accounts.length <= 1) {
    throw new Error("You must have at least one account");
  }

  // Delete all transactions in this account first
  await supabase
    .from("transactions")
    .delete()
    .eq("account_id", id)
    .eq("user_id", user.id);

  const { error } = await supabase
    .from("accounts")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);
```
```ts
  const updates = orderedIds.map((id, index) =>
    supabase
      .from("accounts")
      .update({ sort_order: index })
      .eq("id", id)
      .eq("user_id", user.id),
  );
```

### `src/app/actions/budgets.ts:198-209` & `224-229`
```ts
  const { error } = await supabase
    .from("budgets")
    .update({
      category_id: valid.category_id,
      amount: valid.amount,
      start_date: valid.startDate,
      end_date: valid.endDate,
      month,
      year,
    })
    .eq("id", id)
    .eq("user_id", user.id);
```
```ts
  const { error } = await supabase
    .from("budgets")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);
```

### `src/app/actions/recurring.ts:33-39`, `68-89`, `151-166`, `179-184`
```ts
  const { data, error } = await supabase
    .from('accounts')
    .select('id')
    .eq('id', accountId)
    .eq('user_id', userId)
    .single();
  if (error || !data) throw new Error('Account not found or access denied');
```
```ts
    .eq('user_id', user.id)
    .order('next_due_date', { ascending: true });

  if (error) {
    console.warn('Error fetching recurring bills:', error.message);
    return [];
  }
```
```ts
    .eq('id', id)
    .eq('user_id', user.id);
```
```ts
  const { error } = await supabase
    .from('recurring_bills')
    .delete()
    .eq('id', id)
    .eq('user_id', user.id);
```

### `src/components/accounts-client.tsx:717-719`
```tsx
                      <p className="text-sm text-center text-red-600 font-medium">
                        Are you sure? This cannot be undone.
                      </p>
```

### `src/app/(main)/transactions/[id]/edit/page.tsx:378-383`
```tsx
          {accounts.map((acc) => (
            <option key={acc.id} value={acc.id}>
              {acc.name} ({formatCurrency(Number(acc.balance))})
            </option>
          ))}
```

---

## 3. Exact Change Instructions (Delete / Add Summary)

Copy-ready code for every file lives in [2026-12-19-soft-delete-archive-accounts.md](../superpowers/plans/2026-12-19-soft-delete-archive-accounts.md) (`Tasks 1–5`). Summary:

1. **Add `0013_archived_account_ledger_support.sql`:** Replace `public.update_transaction` keeping identical signature/grants; widen account lock and target-account check with `OR id = v_old_tx.account_id` / `OR p_account_id = v_old_tx.account_id`; drop `AND deleted_at IS NULL` only on same-account and `v_old_tx.account_id` reversal updates while keeping it on the `p_account_id` new-account update branch.
2. **Add `account-label.ts` & `delete-account-tx.ts`:** Pure display formatter (`(Archived)`) and atomic `withAuthDb` archiver locking active accounts (`ORDER BY id FOR UPDATE`), guarding `activeAccounts.length <= 1`, setting `deleted_at` on the target account and its active `recurring_bills`, counting preserved historical `transactions`.
3. **Delete from `tx-writes.ts`:** Remove `isNull(accounts.deletedAt),` strictly from `settleTransactionInTx` (`line 159`) and `deleteTransactionInTx` (`line 213`). Keep `isNull(accounts.deletedAt)` untouched in `createTransactionInTx`.
4. **Delete physical `.delete()` from `accounts.ts`, `budgets.ts`, `recurring.ts`:** Rewire `deleteAccount` to `withAuthDb` + `deleteAccountInTx` (add `revalidatePath("/recurring")`); convert `deleteBudget` and `deleteRecurringBill` to `.update({ deleted_at: new Date().toISOString() })` with `.is("deleted_at", null)`.
5. **Add `.is("deleted_at", null)`:** To `updateAccount`, `reorderAccounts`, `updateBudget`, `assertAccountOwnership`, `getRecurringBills`, `updateRecurringBill`. Replace `getRecurringBills` `return [];` on error with `throw error;`.
6. **Add `(Archived)` display & edit preservation:** Update `getTransactions` primary select, `getTransactionsForExport`, `getTransactionById`, `dashboard-queries.ts`, `dashboard-formatters.ts`, `budget-analytics.ts`, and `edit/page.tsx` `<select>`. Update `accounts-client.tsx:717-719` warning copy + non-zero balance banner.
7. **Add to `scripts/drift-check.ts`:** Register `src/lib/accounts/account-label.ts` and `src/lib/accounts/delete-account-tx.ts` (`hardFail: true`).

---

## 4. Explicit "Do Not Touch" List

| Path | Reason |
| :--- | :--- |
| `supabase/migrations/0001*` – `0012*` | Immutable applied migrations; always add `0013` forward. |
| `src/lib/db/schema.ts`, `src/lib/validations/` | No schema or Zod changes needed (`P1-1` deferred). |
| `src/lib/accounts/adjust-balance-tx.ts` | Balance adjustment must stay forbidden on archived accounts (`isNull(accounts.deletedAt)` stays). |
| `createTransactionInTx` in `src/lib/transactions/tx-writes.ts` | Creating *new* transactions on archived accounts must stay blocked. |
| `src/app/(main)/transactions/page.tsx`, `src/components/dashboard-client.tsx`, `src/components/transaction-detail-sheet.tsx`, `src/components/transaction-item.tsx`, `src/components/budget-detail-client.tsx` | Server-side `formatAccountDisplayName` covers all of them with zero UI edits. |
| `getTransactions` legacy fallback (`src/app/actions/transactions.ts:92-134`) | Tracked separately under `P2-2`. |
| `package.json` `dependencies` / `devDependencies` | Zero new dependencies allowed. |
| `src/lib/store/optimistic-reducers.ts` | Client float math (`P2-1`) is out of scope. |

---

## 5. Numbered Execution Order

1. **Task 1 (`0013` SQL + contract test):** Write `archived-account-migration.test.ts` (RED) → create `0013_archived_account_ledger_support.sql` → verify pass (GREEN).
2. **Task 2 (`account-label`, `delete-account-tx`, `tx-writes`):** Write `account-label.test.ts`, `delete-account-tx.test.ts`, `tx-writes-archived.test.ts` (RED) → create both helpers + edit `tx-writes.ts` → verify pass (GREEN).
3. **Task 3 (Server Actions):** Update `accounts.ts`, `budgets.ts`, `recurring.ts` → verify `grep` finds zero `.delete(` calls across those 3 files.
4. **Task 4 (`(Archived)` labels + edit safety + warning copy):** Update `transactions.ts`, `dashboard-queries.ts`, `dashboard-formatters.ts`, `budget-analytics.ts`, `edit/page.tsx`, `accounts-client.tsx` → run `npm run build:check`.
5. **Task 5 (Drift + verification + deploy):** Update `scripts/drift-check.ts`, run `npm run drift:check && npm test && npm run lint && npm run build:check && npm run build`, apply `0013` via `npm run db:migrate` alongside Vercel deploy, update `SESSION_STATE.md` / `audit-remaining-issues.md` / `CHANGELOG.md`, commit with `Spec:`, `Plan:`, and `Refs: ADR-0004`.

---

## 6. Acceptance Criteria Checklist

- [x] Zero `.delete(` calls remain in `accounts.ts`, `budgets.ts`, or `recurring.ts`.
- [x] `deleteAccount` archives atomically via `withAuthDb` + `deleteAccountInTx`, locks active accounts (`FOR UPDATE`), guards last active account, soft-deletes linked active `recurring_bills`, preserves `transactions`, and revalidates `/accounts`, `/`, `/transactions`, and `/recurring`.
- [x] `updateAccount`, `reorderAccounts`, `updateBudget`, `assertAccountOwnership`, `getRecurringBills`, and `updateRecurringBill` all filter `deleted_at IS NULL`.
- [x] `getRecurringBills` throws on DB error instead of returning `[]`.
- [x] `settleTransactionInTx` and `deleteTransactionInTx` reconcile owned archived accounts while `createTransactionInTx` still rejects them.
- [x] `0013_archived_account_ledger_support.sql` preserves `ADR-0001` security/grants, allows keeping/reversing `v_old_tx.account_id`, and rejects moving into a different archived account.
- [x] History views and CSV export show `<Name> (Archived)`; `/transactions/[id]/edit` preserves the archived `<option>` in `<select>`.
- [x] `accounts-client.tsx` clearly warns about archiving, recurring bills deleted, preserved history, and non-zero balance removed from Total Balance.
- [x] `account-label.ts` and `delete-account-tx.ts` are `<= 250 LOC` and registered `hardFail: true` in `scripts/drift-check.ts`.
- [x] `npm run drift:check`, `npm test` (`0` fail), `npm run lint` (`0` errors), `npm run build:check` (`0` errors), and `npm run build` (`exit 0`) all pass.
- [ ] Migration `0013` applied via `npm run db:migrate` alongside Vercel deploy.


