# ADR-0004: Consistent Soft-Delete (`deleted_at`) & Archive-Only Account Deletion

- **Date:** 2026-12-19
- **Status:** Accepted (Option B) — Implemented Locally (Migration `0013` pending remote deploy)
- **Related Audit:** [audit-remaining-issues.md](../audit-remaining-issues.md) (`P1-2`)
- **Related Spec:** [2026-12-19-soft-delete-archive-accounts-design.md](../superpowers/specs/2026-12-19-soft-delete-archive-accounts-design.md)
- **Related Plan:** [2026-12-19-soft-delete-archive-accounts.md](../superpowers/plans/2026-12-19-soft-delete-archive-accounts.md)
- **Related Handover:** [2026-12-19-soft-delete-archive-accounts.md](../handovers/2026-12-19-soft-delete-archive-accounts.md)

---

## 1. Context & Operational Problem

Migration `0005_heavy_rocks.sql` added `deleted_at TIMESTAMPTZ` and partial indexes (`WHERE deleted_at IS NULL`) to `transactions`, `budgets`, `recurring_bills`, and `accounts`, and all Drizzle analytical/write paths (`dashboard-queries.ts`, `budget-analytics.ts`, `health-analytics.ts`, `tx-writes.ts`, `adjust-balance-tx.ts`) plus `0011`/`0012` SQL RPCs filter `deleted_at IS NULL`.

However, the `@supabase/ssr` CRUD Server Actions drifted from this contract (`docs/audit-remaining-issues.md`, `P1-2`):

1. **Physical deletes despite `deleted_at`:** `deleteAccount` (`src/app/actions/accounts.ts:118-131`), `deleteBudget` (`src/app/actions/budgets.ts:224-228`), and `deleteRecurringBill` (`src/app/actions/recurring.ts:179-183`) issue physical `.delete()` calls. `deleteAccount` also ignores `{ error }` on the `transactions` delete (`lines 119–123`), checks `accounts.length <= 1` in a separate unlocked query (`lines 108–116`), and relies on `ON DELETE CASCADE` (`0001:48`, `0004:7`) to physically wipe `recurring_bills`.
2. **Missing `deleted_at IS NULL` filters:** `updateAccount` (`accounts.ts:89-93`), `reorderAccounts` (`accounts.ts:144-150`), `updateBudget` (`budgets.ts:198-209`), `assertAccountOwnership` (`recurring.ts:28-40`), `getRecurringBills` (`recurring.ts:68-84`), and `updateRecurringBill` (`recurring.ts:151-166`) omit `.is("deleted_at", null)`. Notably, `assertAccountOwnership` allows creating/updating recurring bills bound to a soft-deleted account, which then fails in `pay_recurring_bill`.
3. **Swallowed read error:** `getRecurringBills` (`recurring.ts:86-89`) catches query errors and returns `[]`, masking DB outages on `/recurring` (`src/app/(main)/recurring/page.tsx:10-15`) as "no bills".
4. **No unique constraint risk:** Migrations `0001`–`0012` define no `UNIQUE` constraints on `accounts`, `budgets`, `recurring_bills`, or `transactions` (only `users.email`), so soft-deleted rows never block re-creation of similarly named wallets or category budgets.

---

## 2. Options Considered & Trade-Off Matrix (for `deleteAccount`)

While soft-deleting `budgets` and `recurring_bills` has zero child-table impact, `accounts` owns both `transactions` and `recurring_bills`. Three options were evaluated:

### Option A — Atomic Soft-Delete Cascade
- Single `withAuthDb` transaction: lock active accounts (`active > 1`), set `deleted_at = now()` on the account, its active `transactions`, and its active `recurring_bills`.
- *Pros:* Exact reversible mirror of current `ON DELETE CASCADE`; zero orphan crashes; zero edits to `tx-writes.ts` or `update_transaction`.
- *Cons:* Hides historical income/expense records when a user simply closes an old wallet, distorting past monthly reports unless restored in SQL.

### Option B — Archive Wallet & Preserve Historical Transactions (Chosen)
- Single `withAuthDb` transaction: lock active accounts (`active > 1`), set `deleted_at = now()` on the account and its active `recurring_bills`, while keeping historical `transactions` visible in `/transactions`, monthly cashflow (`monthly-summary.ts`), trends, and budgets (`budget-analytics.ts`).
- *Pros:* Preserves lifetime personal/family cashflow accuracy when closing an old bank/e-wallet (`docs/business-context.md`), prevents orphaned recurring bills from crashing `pay_recurring_bill` or skewing overdue health checks (`health-analytics.ts:38-48`), and stops permanent accidental loss.
- *Cons:* Higher engineering surface than Option A — `tx-writes.ts` (`settleTransactionInTx`, `deleteTransactionInTx`) and `update_transaction` (`0012:366-430`) currently reject `accounts.deleted_at IS NOT NULL`, `transactions/[id]/edit/page.tsx` only loads active accounts from `getAccounts()`, and archiving a wallet with a non-zero balance hides that balance from `dashboardTotalBalance` unless warned or blocked.

### Option C — Block Delete If Non-Empty
- Reject deleting any account that still has active `transactions` or `recurring_bills`.
- *Pros:* Strictest accounting invariant; zero silent history loss or balance drop.
- *Cons:* High mobile UX friction because Voney has no bulk "reassign all transactions" flow.

| Dimension | Option A (Cascade Soft-Delete) | Option B (Archive Wallet — Chosen) | Option C (Block Non-Empty) |
| :--- | :--- | :--- | :--- |
| **Historical Reporting Accuracy** | Low (wipes closed-wallet history from reports) | High (preserves past cashflow & budgets) | High (forces manual cleanup) |
| **Engineering Complexity** | Low (no `tx-writes` / RPC / edit-page changes) | Moderate (reconcile existing-tx paths + edit dropdown) | Low–Moderate (check counts only; UX gap) |
| **Data Integrity & Orphan Risk** | None (all children soft-deleted atomically) | Low when `recurring_bills` soft-deleted + existing-tx paths updated | None (no archived wallet with children) |
| **Mobile UX Friction** | Low | Low (single confirm action; details finalized in Spec) | High (no bulk reassign UI) |

---

## 3. Decision & Architectural Invariants

**Chosen:** **Option B** (Archive Wallet — preserve historical transactions, soft-delete account and its active recurring bills atomically, enforce `deleted_at IS NULL` across CRUD actions, and throw errors in `getRecurringBills`).

This establishes the following invariants:

1. **Consistent soft-delete across all 4 soft-deletable tables:** `accounts`, `budgets`, `recurring_bills`, and `transactions` are soft-deleted via `deleted_at` in Server Actions, never physically deleted by user-facing mutations.
2. **Atomic account archiving (`withAuthDb`):** `deleteAccount` executes inside a single `withAuthDb` transaction (`src/lib/accounts/delete-account-tx.ts`, `<= 250 LOC`) that locks the user's active accounts (`deleted_at IS NULL`, `FOR UPDATE`), enforces at least 1 active account remains, sets `deleted_at` on the target account, and sets `deleted_at` on its active `recurring_bills` so no orphaned bills remain payable or trigger overdue health warnings.
3. **Narrow existing-transaction exception vs. strict new-write guard:**
   - **New writes / assignments MUST still require `accounts.deleted_at IS NULL`:** `createTransaction`, `createTransfer`, `adjustAccountBalance`, `payRecurringBill`, `createRecurringBill`/`updateRecurringBill` (`assertAccountOwnership`), and reassigning a transaction to a *different* `p_account_id` in `update_transaction`.
   - **Existing-transaction reconciliation on an owned archived wallet** (`settleTransaction`, `deleteTransaction`, and keeping/reversing `v_old_tx.account_id` in `update_transaction`) must be explicitly specified in the companion Spec (whether reconciled via `0013` + `tx-writes.ts` update or treated read-only — locked at Checkpoint 2).
4. **No swallowed read errors in `getRecurringBills`:** Throw DB errors instead of returning `[]`, matching `getAccounts()`.
5. **Active-only CRUD mutations & ownership guards:** `updateAccount`, `reorderAccounts`, `updateBudget`, `updateRecurringBill`, `assertAccountOwnership`, and `getRecurringBills` all filter `deleted_at IS NULL`.

---

## 4. Consequences & Accepted Technical Debt

- **No Restore / Trash UI (YAGNI):** Soft-delete on `accounts`, `budgets`, and `recurring_bills` serves as a manual DB-level recovery net (Supabase SQL) and historical ledger preservation — no Trash/Unarchive screen is added in this scope.
- **Hidden Archived Balance:** Because `dashboard-queries.ts:55` and `health-analytics.ts:21` sum only active accounts (`deleted_at IS NULL`), archiving a wallet removes its balance from `dashboardTotalBalance` (UX warning vs. zero-balance block will be finalized in Checkpoint 2).
- **Accepted Deferred Scope:** Full Zod validation / discarded reorder errors (`P1-1`), client optimistic float math (`P2-1`), and `accounts-client.tsx` god-file decomposition (`P2-3`) remain tracked separately in `docs/audit-remaining-issues.md`.


