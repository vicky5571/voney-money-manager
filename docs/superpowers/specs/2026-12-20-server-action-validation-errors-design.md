# Server Action Zod Validation & Error-Handling Hardening Design Specification

- **Date:** 2026-12-20
- **Status:** Implemented Locally
- **Audit Item:** [audit-remaining-issues.md](../../audit-remaining-issues.md) (`P1-1`)
- **Related Plan:** [2026-12-20-server-action-validation-errors.md](../plans/2026-12-20-server-action-validation-errors.md)
- **Related Handover:** [2026-12-20-server-action-validation-errors.md](../../handovers/2026-12-20-server-action-validation-errors.md)

---

## 1. Executive Summary & Goal

Implements `P1-1` from [audit-remaining-issues.md](../../audit-remaining-issues.md): close remaining runtime validation gaps and silent error paths across 4 Server Action modules (`categories.ts`, `transactions.ts`, `accounts.ts`, `auth.ts`) by centralizing all checks in `src/lib/validations/` (Zod v4), checking every database/Auth `{ error }` return, and replacing the dead `revalidatePath('/categories')` path with `'/'` and `'/transactions'`.

**No ADR required:** This enforces existing invariants in `AGENTS.md` (Zod SSOT validation + mandatory `{ error }` checks) with zero schema migrations or architectural tradeoffs.

---

## 2. UX Flow (User-Facing)

- **Categories (`/add`, `/budgets`, `category-manager-sheet.tsx`):** Editing/creating/deleting/reordering custom categories now refreshes `/` and `/transactions` caches too (instead of dead `/categories`), surfaces real DB errors on delete lookup or reorder failures, and rejects malformed names/icons/hex colors/types/scopes before hitting Postgres. Reordering default system categories (`user_id IS NULL`, `0` rows matched) still succeeds without error.
- **Accounts (`/accounts`):** Rejects whitespace-only account names (`"   "`), centralizes `balance` and `adjustAccountBalance` validation in Zod, and surfaces reorder DB errors instead of claiming success.
- **Transfers (`/add`, offline sync):** Validates UUID account IDs, distinct accounts, `amount` (`> 0`, finite, `<= 1e12`), `YYYY-MM-DD` date, and `note` (`<= 200`) via Zod while still accepting offline deterministic root IDs (`offline_tr_<uuid>`).
- **Profile (`/profile`):** Rejects empty or `> 60`-char display names before updating Auth metadata, and surfaces `supabase.auth.updateUser` errors cleanly instead of silently ignoring them.

---

## 3. SSOT Schema / Type Changes (`src/lib/validations/`)

- **`src/lib/db/schema.ts`:** **No changes.**

### 3.1 New: `src/lib/validations/category.ts`
- `categorySchema`:
  - `name`: `z.string().trim().min(1, 'Category name is required').max(50, 'Category name must be 50 characters or less')`
  - `icon`: `z.string().trim().min(1, 'Icon is required').max(40, 'Icon name is too long').regex(/^[A-Za-z0-9]+$/, 'Invalid icon name')`
  - `color`: `z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Invalid hex color')` *(matches all 16 colors in `src/constants/categories.ts:122-139` and all defaults)*
  - `type`: `z.enum(['income', 'expense'])`
  - `scope`: `z.enum(['personal', 'business']).optional()`
- `categoryIdSchema`: `z.string().uuid('Invalid category ID')`
- `reorderCategoriesSchema`: `z.array(z.string().uuid('Invalid category ID'))`
- Exported inferred type: `CategoryInput = z.infer<typeof categorySchema>`

### 3.2 Update: `src/lib/validations/account.ts`
- `createAccountSchema`:
  - `name`: `z.string().trim().min(1, 'Account name is required').max(50)`
  - `type`: `z.enum(['cash', 'bank', 'e-wallet'])`
  - `icon`: `z.string().optional()`
  - `balance`: `z.number().finite('Invalid balance').min(0, 'Invalid balance').max(1e12, 'Invalid balance').optional()`
- `updateAccountSchema = createAccountSchema.omit({ balance: true })`
- `reorderAccountsSchema = z.array(z.string().uuid('Invalid account ID'))`
- `adjustBalanceSchema`:
  - `accountId`: `z.string().uuid('Invalid account ID')`
  - `newBalance`: `z.number().finite('Please enter a valid balance').min(0, 'Please enter a valid balance').max(1e12, 'Please enter a valid balance')`
  - `note`: `z.string().max(200, 'Note must be 200 characters or less').optional()`
- Exported inferred types: `CreateAccountInput`, `UpdateAccountInput`, `AdjustBalanceInput`.

### 3.3 Update: `src/lib/validations/transaction.ts`
- `createTransactionSchema`: tighten `transaction_date` from `z.string().min(1, ...)` to `z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid transaction date (YYYY-MM-DD)')`.
- Add `createTransferSchema`:
  - `id`: `z.string().min(1).max(100).optional()` *(must NOT be `.uuid()`, because offline transfers pass `offline_tr_<uuid>` from `add/page.tsx:159`)*
  - `from_account_id`: `z.string().uuid('Please select a source account')`
  - `to_account_id`: `z.string().uuid('Please select a destination account')`
  - `amount`: `z.number().finite('Invalid transfer amount').positive('Transfer amount must be greater than 0').max(1e12, 'Transfer amount is too large')`
  - `transaction_date`: `z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid transaction date (YYYY-MM-DD)')`
  - `note`: `z.string().max(200, 'Note must be 200 characters or less').optional()`
  - `.refine((d) => d.from_account_id !== d.to_account_id, { message: 'Source and destination accounts must be different', path: ['to_account_id'] })`
- Exported inferred type: `CreateTransferInput = z.infer<typeof createTransferSchema>`.

### 3.4 Update: `src/lib/validations/auth.ts`
- Add `updateProfileSchema`:
  - `displayName`: `z.string().trim().min(1, 'Display name cannot be empty').max(60, 'Display name must be 60 characters or less')`
- Exported inferred type: `UpdateProfileInput = z.infer<typeof updateProfileSchema>`.

---

## 4. SQL Migration / RLS / RPC Contracts

- **Database migrations:** **None.** All changes are TypeScript validation and error-handling only.

---

## 5. Pure Logic & Server Action Contracts

1. **`src/app/actions/categories.ts`:**
   - `createCategory(formData)`: validate via `categorySchema.safeParse(formData)`; insert `parsed.data` (keep `is_default: false`, `sort_order: 100`, `scope: parsed.data.scope ?? 'personal'`); revalidate `/add`, `/budgets`, `/`, `/transactions` (drop `/categories`).
   - `updateCategory(id, formData)`: validate `id` via `categoryIdSchema` and `formData` via `categorySchema`; build update payload from `parsed.data` (include `scope` only when defined); revalidate `/add`, `/budgets`, `/`, `/transactions`.
   - `deleteCategory(id)`: validate `id` via `categoryIdSchema`; capture `{ data: existing, error: lookupError }` on lookup query — throw `lookupError` **before** checking `!existing || existing.is_default || existing.user_id !== user.id`; revalidate `/add`, `/budgets`, `/`, `/transactions`.
   - `reorderCategories(orderedIds)`: validate `orderedIds` via `reorderCategoriesSchema`; await `Promise.all(updates)`; inspect `results.find((r) => r.error)?.error` and throw if present (never throw on `0` rows matched for system default categories); revalidate `/add`, `/budgets`, `/`, `/transactions`.
2. **`src/app/actions/transactions.ts`:**
   - `createTransfer(formData)`: replace manual `if` checks (`lines 431–441`) with `createTransferSchema.safeParse(formData)`; pass `parsed.data` fields into `createTransferAtomic`.
3. **`src/app/actions/accounts.ts`:**
   - `createAccount(formData)`: validate all 4 fields (`name`, `type`, `icon`, `balance`) via `createAccountSchema.safeParse(formData)`; drop manual `balance` `if` block (`lines 51–57`).
   - `updateAccount(id, formData)`: unchanged signature, now uses trimmed `updateAccountSchema` (`omit({ balance: true })`).
   - `reorderAccounts(orderedIds)`: validate `orderedIds` via `reorderAccountsSchema`; inspect `results.find((r) => r.error)?.error` from `Promise.all(updates)` and throw if present.
   - `adjustAccountBalance(accountId, newBalance, note)`: validate `{ accountId, newBalance, note }` via `adjustBalanceSchema.safeParse(...)`; drop manual `newBalance` `if` block (`lines 153–155`).
4. **`src/app/actions/auth.ts`:**
   - `updateUserProfile(displayName)`: validate `{ displayName }` via `updateProfileSchema.safeParse({ displayName })`; return `{ success: false, error: ... }` on invalid input; capture `const { error: authError } = await supabase.auth.updateUser({ data: { display_name: trimmed } });` and return `{ success: false, error: authError.message }` if `authError`.

---

## 6. State Machine / Failure & Recovery Modes

- **Invalid payload:** Returns/throws the first Zod issue message immediately before any Supabase or Drizzle call executes.
- **Partial reorder error:** If any single update inside `Promise.all` returns `{ error }`, the action throws that error rather than claiming success.
- **`deleteCategory` lookup error:** Propagates the real Supabase error instead of misreporting `'System default categories cannot be deleted'`.
- **`reorderCategories` with default categories:** Default rows (`user_id IS NULL`) match `0` rows without error, preserving existing local-order fallback in `add/page.tsx` and `category-manager-sheet.tsx`.
- **`updateUserProfile` Auth/DB split (accepted limitation):** If `auth.updateUser` succeeds and `public.users` update fails, returns `{ success: false, error: dbError.message }` (cross-system Auth+Postgres rollback is out of scope).
- **Backward compatibility:** Action parameter types and return shapes stay unchanged — zero UI caller edits required.

---

## 7. Acceptance Criteria & Non-Goals

**Acceptance Criteria:**
1. `src/lib/validations/category.ts` exists and `account.ts`, `transaction.ts`, and `auth.ts` define all schemas specified in Section 3.
2. Zero manual `balance` / `newBalance` / `from_account_id !== to_account_id` / `note.length` / `displayName.trim()` guards remain in `createAccount`, `adjustAccountBalance`, `createTransfer`, or `updateUserProfile`.
3. Zero references to dead `revalidatePath('/categories')` remain in `src/app/actions/categories.ts`; all 4 mutation actions revalidate `/add`, `/budgets`, `/`, and `/transactions`.
4. `reorderCategories`, `reorderAccounts`, `deleteCategory` lookup, and `updateUserProfile`'s `auth.updateUser` all explicitly inspect and surface `{ error }`.
5. `createTransferSchema` accepts `offline_tr_<uuid>` IDs and rejects same-account, non-UUID accounts, invalid dates, `NaN`/`Infinity`, `<= 0`, and `> 1e12`.
6. `src/lib/__tests__/p1-validations.test.ts` tests every new/updated schema cleanly under `tsx --test`.
7. `npm run drift:check`, `npm test`, `npm run lint`, `npm run build:check`, and `npm run build` all pass.

**Non-Goals (Explicitly Excluded):**
- Database migrations or RLS changes.
- UI component edits (`category-manager-sheet.tsx`, `profile-client.tsx`, `accounts-client.tsx`, `add/page.tsx`).
- `signOutAction` error checking.
- Cross-system rollback between Supabase Auth metadata and `public.users`.
- Adding `id` UUID guards to `updateAccount`/`deleteAccount`/`updateBudget`/`deleteBudget`/`updateRecurringBill`/`deleteRecurringBill` beyond `P1-1` scope.
- `P2` / `P3` backlog items.

---

## 8. Verification Checklist

- [x] `grep -rn "revalidatePath('/categories')" src/` returns empty
- [x] `npm run drift:check` -> `✅ No drift detected. All invariants pass.`
- [x] `npm test` -> `0` failures (`p1-validations.test.ts` passes; `3` env-gated skips in `rls.test.ts`)
- [x] `npm run lint` -> `0` errors
- [x] `npm run build:check` -> `0` errors
- [x] `npm run build` -> `exit 0`
