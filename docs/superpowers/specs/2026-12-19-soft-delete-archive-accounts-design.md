# Consistent Soft-Delete (`deleted_at`) & Archive-Only Account Deletion Design Specification

- **Date:** 2026-12-19
- **Status:** Implemented Locally (Migration `0013` pending deploy)
- **ADR:** [ADR-0004](../../adr/0004-soft-delete-archive-accounts.md)
- **Related Plan:** [2026-12-19-soft-delete-archive-accounts.md](../plans/2026-12-19-soft-delete-archive-accounts.md)
- **Related Handover:** [2026-12-19-soft-delete-archive-accounts.md](../../handovers/2026-12-19-soft-delete-archive-accounts.md)

---

## 1. Executive Summary & Goal

Implements `P1-2` from [audit-remaining-issues.md](../../audit-remaining-issues.md) using **Option B** from [ADR-0004](../../adr/0004-soft-delete-archive-accounts.md): standardize soft-delete (`deleted_at`) across all 4 soft-deletable tables (`accounts`, `budgets`, `recurring_bills`, `transactions`), **archive** deleted wallets while preserving their historical transactions, atomically soft-delete active `recurring_bills` linked to an archived wallet, reconcile existing transactions on owned archived wallets cleanly via `0013` + `tx-writes.ts`, surface `(Archived)` labels in history/edit UI, and stop `getRecurringBills()` from swallowing DB errors.

---

## 2. UX Flow (User-Facing)

- **Deleting a wallet (`/accounts`):**
  - Confirm dialog in `src/components/accounts-client.tsx` explicitly explains: *"This wallet will be archived and its active recurring bills will be deleted. Past transactions will remain in your history as (Archived)."*
  - If `Number(selectedAccount.balance) !== 0`, displays an extra warning line noting the remaining balance will be removed from Total Balance.
  - Allows archiving even when balance ≠ 0 or unsettled transactions exist (low mobile friction).
  - Enforces at least 1 active wallet (`"You must have at least one account"`).
- **Viewing history (`/transactions`, dashboard recent list, detail sheet, `/budgets/[id]`, CSV export):**
  - Transactions linked to an archived wallet remain visible and counted in monthly reports/budgets, with wallet names rendered as `"<Wallet Name> (Archived)"` via server-side formatting (`formatAccountDisplayName`).
- **Editing/settling/deleting an old transaction on an archived wallet:**
  - `/transactions/[id]/edit` preserves the transaction's archived `account_id` in the `<select>` as `"<Wallet Name> (Archived)"` so fixing a typo keeps the wallet intact; the user can optionally move the transaction to an active wallet, **cannot** move a transaction *into* an archived wallet, and **cannot** create new transactions/transfers/recurring bills on an archived wallet.
  - Settling or deleting an existing transaction on an archived wallet succeeds cleanly instead of failing with `"Account not found or access denied"`.
- **Deleting a budget or recurring bill (`/budgets`, `/budgets/[id]`, `/recurring`):**
  - Visually unchanged; sets `deleted_at` instead of physical `.delete()`.
- **DB outage on `/recurring`:**
  - `getRecurringBills()` throws the error (matching `getAccounts()`) instead of rendering a misleading empty bills state.

---

## 3. SSOT Schema / Type Changes

- **`src/lib/db/schema.ts` & `src/lib/validations/`:** **No changes.** All 4 `deleted_at` columns and `0005` partial indexes already exist; no `UNIQUE` constraints conflict with soft-deleted rows.
- **Helper return type (`src/lib/accounts/delete-account-tx.ts`):**
  ```ts
  export interface ArchiveAccountResult {
    archivedBalance: number;
    archivedRecurringCount: number;
    historicalTxCount: number;
  }
  ```
- **Action return shape update (`getTransactionById` in `src/app/actions/transactions.ts`):**
  Adds joined `accounts ( id, name, deleted_at )` (existing fields unchanged).
- **Read mappers (`getTransactions`, `getTransactionsForExport`, `mapRecentTransactions`, `getBudgetDetailInTx`):**
  Format `name` / `accountName` server-side via `formatAccountDisplayName(name, deletedAt)` — zero changes required in `transactions/page.tsx`, `dashboard-client.tsx`, `transaction-detail-sheet.tsx`, `transaction-item.tsx`, or `budget-detail-client.tsx`.

---

## 4. SQL Migration / RLS / RPC Contracts

### New Migration: `supabase/migrations/0013_archived_account_ledger_support.sql`

- Replaces `public.update_transaction(UUID, TEXT, NUMERIC, UUID, UUID, DATE, TEXT, BOOLEAN)` with **identical signature** (zero breaking switchover window; no `p_user_id`).
- Preserves all `ADR-0001` hardening: `SECURITY DEFINER`, `SET search_path = ''`, schema-qualified objects, `auth.uid()` check, `'NaN'::numeric` guard, `REVOKE ALL` from `PUBLIC`/`anon`/`service_role`, `GRANT EXECUTE` strictly to `authenticated`.
- **Exact behavioral delta from `0012_transactional_ledger_rpcs.sql:365-431`:**
  1. Account lock query:
     ```sql
     PERFORM 1
     FROM public.accounts
     WHERE id IN (v_old_tx.account_id, p_account_id)
       AND user_id = v_user_id
       AND (deleted_at IS NULL OR id = v_old_tx.account_id)
     ORDER BY id
     FOR UPDATE;
     ```
  2. Target account validation: allow `p_account_id` if `deleted_at IS NULL` **OR** `p_account_id = v_old_tx.account_id` (both requiring `user_id = v_user_id`). Moving a transaction *into* a different archived account still raises `'Account not found or access denied'`.
  3. Balance updates:
     - Same account (`v_old_tx.account_id = p_account_id`): update with `WHERE id = p_account_id AND user_id = v_user_id` (no `deleted_at IS NULL`).
     - Different accounts (`v_old_tx.account_id <> p_account_id`):
       - Reversing `v_old_tx.account_id`: `WHERE id = v_old_tx.account_id AND user_id = v_user_id` (allows moving *off* an archived wallet).
       - Applying `p_account_id`: `WHERE id = p_account_id AND user_id = v_user_id AND deleted_at IS NULL` (blocks moving *into* an archived wallet).
- **`0011` (`increment_account_balance`), `create_transfer`, and `pay_recurring_bill`:** **Unchanged** (strictly require `accounts.deleted_at IS NULL`).

---

## 5. Pure Logic & Transaction Helper Signatures (`src/lib/`)

### 5.1 `src/lib/accounts/account-label.ts` (`<= 20 LOC`, client-safe)
```ts
/** Formats an account name for display, appending `(Archived)` when soft-deleted. */
export function formatAccountDisplayName(
  name: string,
  deletedAt?: string | Date | null,
): string {
  return deletedAt ? `${name} (Archived)` : name;
}
```

### 5.2 `src/lib/accounts/delete-account-tx.ts` (`<= 90 LOC`, server/Drizzle)
```ts
export interface ArchiveAccountResult {
  archivedBalance: number;
  archivedRecurringCount: number;
  historicalTxCount: number;
}

/** Archives an account and soft-deletes its active recurring bills while preserving transactions. */
export async function deleteAccountInTx(
  tx: AuthDbTx,
  userId: string,
  accountId: string,
  now: Date = new Date(),
): Promise<ArchiveAccountResult>
```
Execution order inside `tx`:
1. Select all active accounts for `userId` (`eq(accounts.userId, userId), isNull(accounts.deletedAt)`) ordered by `accounts.id` with `.for('update')`.
2. Locate `target = activeAccounts.find((a) => a.id === accountId)`. If missing, throw `new Error('Account not found')`.
3. If `activeAccounts.length <= 1`, throw `new Error('You must have at least one account')`.
4. `UPDATE accounts SET deleted_at = now WHERE id = accountId AND user_id = userId AND deleted_at IS NULL`.
5. `UPDATE recurring_bills SET deleted_at = now, updated_at = now WHERE account_id = accountId AND user_id = userId AND deleted_at IS NULL RETURNING id`.
6. `SELECT COUNT(*)::int FROM transactions WHERE account_id = accountId AND user_id = userId AND deleted_at IS NULL`.
7. Return `{ archivedBalance: Number(fromCents(toCents(target.balance))), archivedRecurringCount: archivedBills.length, historicalTxCount: txCountRow?.count ?? 0 }`.

### 5.3 `src/lib/transactions/tx-writes.ts` (targeted edits)
- `createTransactionInTx`: **Unchanged** (strictly requires `isNull(accounts.deletedAt)`).
- `settleTransactionInTx` (`lines 155–161`): remove `isNull(accounts.deletedAt)` on the `UPDATE accounts` balance reconciliation (`eq(accounts.id, transaction.accountId), eq(accounts.userId, userId)`). Keep `isNull(transactions.deletedAt)`.
- `deleteTransactionInTx` (`lines 209–215`): remove `isNull(accounts.deletedAt)` on the `UPDATE accounts` balance reversal (`eq(accounts.id, transaction.accountId), eq(accounts.userId, userId)`). Keep `isNull(transactions.deletedAt)`.

---

## 6. State Machine, Failure & Recovery Modes

### 6.1 Account Lifecycle & Allowed Operations

| Operation | Active Account (`deleted_at IS NULL`) | Archived Account (`deleted_at IS NOT NULL`) |
| :--- | :--- | :--- |
| `getAccounts` / `updateAccount` / `reorderAccounts` | Allowed | Hidden / no-op (filtered out) |
| `createTransaction` / `createTransfer` / `adjustAccountBalance` / `payRecurringBill` | Allowed | **Rejected** (`Account not found or access denied`) |
| `createRecurringBill` / `updateRecurringBill` (`assertAccountOwnership`) | Allowed | **Rejected** (`Account not found or access denied`) |
| `deleteAccount` (archive) | Allowed if `activeCount > 1` (soft-deletes account + active recurring bills; preserves tx) | **Rejected** (`Account not found`) |
| `settleTransaction` / `deleteTransaction` on existing tx | Allowed | **Allowed** (owned by `user_id`; reconciles hidden account balance internally) |
| `update_transaction` keeping same `v_old_tx.account_id` | Allowed | **Allowed** (owned by `user_id`; keeps tx on archived account) |
| `update_transaction` moving tx *off* archived to active account | Allowed | **Allowed** (reverses archived balance, applies active balance) |
| `update_transaction` moving tx *into* a different archived account | — | **Rejected** (`Account not found or access denied`) |

### 6.2 Failure & Recovery Modes
- **Concurrent last-account delete:** Serialized by `SELECT ... FOR UPDATE` on all active accounts for `userId` in deterministic `ORDER BY id` order; second call sees `activeAccounts.length <= 1` (or target already archived) and throws cleanly with zero DB change.
- **Mid-archive error (`deleteAccountInTx`):** Single Drizzle `withAuthDb` transaction rolls back both `accounts.deleted_at` and `recurring_bills.deleted_at`.
- **`getRecurringBills()` DB failure:** Throws `error` instead of returning `[]`, preventing users from misinterpreting an outage as empty bills and creating duplicates.
- **Soft-deleting `budgets` / `recurring_bills`:** Sets `deleted_at = new Date().toISOString()` scoped by `eq("id", id).eq("user_id", user.id).is("deleted_at", null)`.
- **Edit page with archived account:** `getTransactionById` returns `accounts: { id, name, deleted_at }`. If `transaction.account_id` is absent from active `accounts`, `edit/page.tsx` renders an extra `<option value={archivedAccount.id}>{archivedAccount.name} (Archived)</option>` so `selectedAccount` stays valid and never silently resets.
- **Deployment ordering:** `0013_archived_account_ledger_support.sql` is fully backwards-compatible (identical signature to `0012`); it can be applied right before or alongside the Vercel deployment.

---

## 7. Acceptance Criteria & Non-Goals

**Acceptance Criteria:**
1. `deleteAccount` runs atomically via `withAuthDb` + `deleteAccountInTx`, never calls `.delete()`, blocks deleting the last active account (even under concurrent requests), soft-deletes active linked `recurring_bills`, preserves `transactions`, and revalidates `/accounts`, `/`, `/transactions`, and `/recurring`.
2. `deleteBudget` and `deleteRecurringBill` update `deleted_at` instead of calling `.delete()`.
3. `updateAccount`, `reorderAccounts`, `updateBudget`, `assertAccountOwnership`, `getRecurringBills`, and `updateRecurringBill` all include `.is("deleted_at", null)`.
4. `getRecurringBills` throws on DB error instead of returning `[]`.
5. `tx-writes.ts` (`settleTransactionInTx`, `deleteTransactionInTx`) reconciles owned archived accounts while `createTransactionInTx` keeps rejecting them.
6. `0013_archived_account_ledger_support.sql` matches the `0012` signature/security rules and allows keeping or moving *off* `v_old_tx.account_id` while blocking assigning a *different* archived `p_account_id`.
7. Historical transactions from archived wallets render `"<Name> (Archived)"` across `/transactions`, dashboard recent list, detail sheet, `/budgets/[id]`, and CSV export, and `/transactions/[id]/edit` preserves the archived option in `<select>`.
8. `accounts-client.tsx` delete confirmation clearly explains archive semantics and warns when `balance !== 0`.
9. New helper files (`account-label.ts`, `delete-account-tx.ts`) stay `<= 250 LOC` and are registered in `scripts/drift-check.ts` (`hardFail: true`).
10. Unit and migration contract tests pass (`tsx --test`, zero new deps).

**Non-Goals (Explicitly Excluded):**
- Trash / Restore / Unarchive UI.
- Blocking archive when `balance !== 0` or unsettled transactions exist.
- Full Zod validation / discarded reorder errors (`P1-1`).
- Client optimistic float math (`P2-1`) and `accounts-client.tsx` god-file decomposition (`P2-3`).
- Bulk "reassign transactions to another wallet" UI.

---

## 8. Verification Checklist

- [x] `npm run drift:check` -> `✅ No drift detected. All invariants pass.` (0 `p_user_id` in `0013`; new modules `<= 250 LOC`)
- [x] `npm test` -> `0` failures (includes new `delete-account-tx.test.ts`, archived-account cases in `drizzle-writes.test.ts`, `account-label.test.ts`, and `0013` contract test; `3` env-gated skips in `rls.test.ts`)
- [x] `npm run lint` -> `0` errors
- [x] `npm run build:check` -> `0` errors
- [x] `npm run build` -> `exit 0`
- [ ] *(Deploy step)* Apply `supabase/migrations/0013_archived_account_ledger_support.sql` via `npm run db:migrate` alongside Vercel deploy



