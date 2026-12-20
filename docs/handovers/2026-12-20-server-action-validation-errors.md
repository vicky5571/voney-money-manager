# Handover: Server Action Zod Validation & Error-Handling Hardening (`P1-1`)

- **Date:** 2026-12-20
- **Status:** Done Locally
- **Spec:** [2026-12-20-server-action-validation-errors-design.md](../superpowers/specs/2026-12-20-server-action-validation-errors-design.md)
- **Plan:** [2026-12-20-server-action-validation-errors.md](../superpowers/plans/2026-12-20-server-action-validation-errors.md)
- **Audit Item:** [audit-remaining-issues.md](../audit-remaining-issues.md) (`P1-1`)
- **ADR:** None needed (enforces existing `AGENTS.md` SSOT/error-check invariants).

---

## 1. Exact File Inventory & Purpose

### Create
- `src/lib/validations/category.ts` — Zod v4 schemas for category create/update (`categorySchema`), ID (`categoryIdSchema`), and reorder (`reorderCategoriesSchema`).
- `src/lib/__tests__/p1-validations.test.ts` — Deterministic `node:test` unit suite covering all new/updated schemas in `category.ts`, `account.ts`, `transaction.ts`, and `auth.ts`.

### Modify
- `src/lib/validations/account.ts` — Trim `name`, add optional `balance` (`0..1e12`, finite) to `createAccountSchema`, omit `balance` on `updateAccountSchema`, add `reorderAccountsSchema` and `adjustBalanceSchema`.
- `src/lib/validations/transaction.ts` — Tighten `createTransactionSchema.transaction_date` to `YYYY-MM-DD`, add `createTransferSchema` (allowing `offline_tr_<uuid>` optional `id`).
- `src/lib/validations/auth.ts` — Add `updateProfileSchema` (`displayName` trimmed `1..60`).
- `src/app/actions/categories.ts` — Validate all 4 mutations with Zod, check `{ error }` on `deleteCategory` lookup and `reorderCategories` `Promise.all`, replace dead `revalidatePath('/categories')` with `'/'` and `'/transactions'`.
- `src/app/actions/transactions.ts` — Rewire `createTransfer` to `createTransferSchema`.
- `src/app/actions/accounts.ts` — Rewire `createAccount`, `reorderAccounts`, and `adjustAccountBalance` to Zod schemas; check `{ error }` on `reorderAccounts` `Promise.all`.
- `src/app/actions/auth.ts` — Rewire `updateUserProfile` to `updateProfileSchema`; check `{ error }` on `supabase.auth.updateUser`.

---

## 2. Exact Current Code Snippets (Verbatim)

### `src/lib/validations/account.ts:1-11`
```ts
import { z } from 'zod';

export const createAccountSchema = z.object({
  name: z.string().min(1, 'Account name is required').max(50),
  type: z.enum(['cash', 'bank', 'e-wallet']),
  icon: z.string().optional(),
});

export const updateAccountSchema = createAccountSchema;

export type CreateAccountInput = z.infer<typeof createAccountSchema>;
```

### `src/lib/validations/transaction.ts:1-18`
```ts
import { z } from 'zod';

export const createTransactionSchema = z.object({
  id: z.string().uuid().optional(),
  type: z.enum(['income', 'expense']),
  amount: z.number().positive('Amount must be greater than 0'),
  category_id: z.string().uuid('Please select a category'),
  account_id: z.string().uuid('Please select an account'),
  transaction_date: z.string().min(1, 'Please select a date'),
  note: z.string().max(200, 'Note must be 200 characters or less').optional(),
  is_settled: z.boolean().optional(),
});

export const updateTransactionSchema = createTransactionSchema;

export type CreateTransactionInput = z.infer<typeof createTransactionSchema>;
export type UpdateTransactionInput = z.infer<typeof updateTransactionSchema>;
```

### `src/app/actions/categories.ts:34-47`, `109-119`, `139-151`
```ts
  if (!formData.name.trim()) {
    throw new Error('Category name is required');
  }
```
```ts
  // Check if category is a default system category
  const { data: existing } = await supabase
    .from('categories')
    .select('is_default, user_id')
    .eq('id', id)
    .single();

  if (!existing || existing.is_default || existing.user_id !== user.id) {
    throw new Error('System default categories cannot be deleted');
  }
```
```ts
  const updates = orderedIds.map((id, index) =>
    supabase
      .from('categories')
      .update({ sort_order: index })
      .eq('id', id)
      .eq('user_id', user.id)
  );

  await Promise.all(updates);

  revalidatePath('/add');
  revalidatePath('/budgets');
  revalidatePath('/categories');
```

### `src/app/actions/transactions.ts:431-445`
```ts
  if (formData.from_account_id === formData.to_account_id) {
    throw new Error("Source and destination accounts must be different");
  }

  if (!Number.isFinite(formData.amount) || formData.amount <= 0) {
    throw new Error("Transfer amount must be greater than 0");
  }

  if (formData.note && formData.note.length > 200) {
    throw new Error("Note must be 200 characters or less");
  }

  const outId = formData.id ? toDeterministicUuid(`${formData.id}_out`) : undefined;
  const inId = formData.id ? toDeterministicUuid(`${formData.id}_in`) : undefined;
```

### `src/app/actions/accounts.ts:44-58`, `127-140`, `153-155`
```ts
  const parsed = createAccountSchema.safeParse({
    name: formData.name,
    type: formData.type,
    icon: formData.icon,
  });
  if (!parsed.success)
    throw new Error(parsed.error.issues[0]?.message || "Invalid account input");
  if (
    formData.balance !== undefined &&
    (!Number.isFinite(formData.balance) ||
      formData.balance < 0 ||
      formData.balance > 1e12)
  ) {
    throw new Error("Invalid balance");
  }
```
```ts
  const updates = orderedIds.map((id, index) =>
    supabase
      .from("accounts")
      .update({ sort_order: index })
      .eq("id", id)
      .eq("user_id", user.id)
      .is("deleted_at", null),
  );

  await Promise.all(updates);

  revalidatePath("/accounts");
  revalidatePath("/");
```
```ts
  if (!Number.isFinite(newBalance) || newBalance < 0 || newBalance > 1e12) {
    throw new Error("Please enter a valid balance");
  }
```

### `src/app/actions/auth.ts:79-87`
```ts
  const trimmed = displayName.trim();
  if (!trimmed) {
    return { success: false, error: 'Display name cannot be empty' };
  }

  // 1. Update Auth metadata
  await supabase.auth.updateUser({
    data: { display_name: trimmed },
  });
```

---

## 3. Exact Change Instructions (Delete / Add Summary)

Full copy-ready code lives in [2026-12-20-server-action-validation-errors.md](../superpowers/plans/2026-12-20-server-action-validation-errors.md) (`Tasks 1–3`). Summary:

1. **Create `src/lib/validations/category.ts`:** Add `categorySchema`, `categoryIdSchema`, `reorderCategoriesSchema`, and `CategoryInput`.
2. **Update `account.ts`, `transaction.ts`, `auth.ts`:** Trim `account.name`, move `balance` into `createAccountSchema`, omit `balance` in `updateAccountSchema`, add `reorderAccountsSchema`, `adjustBalanceSchema`, tighten `createTransactionSchema.transaction_date` to `YYYY-MM-DD`, add `createTransferSchema` (**keep `id` as `z.string().min(1).max(100).optional()` for `offline_tr_<uuid>`**), and add `updateProfileSchema`.
3. **Delete manual guards & fix errors in `categories.ts`:** Validate all 4 mutations via Zod; capture and throw `lookupError` in `deleteCategory`; check `results.find((r) => r.error)?.error` in `reorderCategories` (do NOT fail on `0` rows matched for system default categories); replace all 4 `revalidatePath('/categories')` with `revalidatePath('/')` and `revalidatePath('/transactions')`.
4. **Delete manual guards & fix errors in `transactions.ts`, `accounts.ts`, `auth.ts`:** Rewire `createTransfer`, `createAccount`, `adjustAccountBalance`, `reorderAccounts` (check `results.find((r) => r.error)?.error`), and `updateUserProfile` (capture `{ error: authError }` from `supabase.auth.updateUser`).

---

## 4. Explicit "Do Not Touch" List

| Path | Reason |
| :--- | :--- |
| `src/app/(main)/add/page.tsx` | Offline transfer ID convention (`offline_tr_${generateUuid()}`) stays unchanged. |
| `src/components/category-manager-sheet.tsx`, `src/components/profile-client.tsx`, `src/components/accounts-client.tsx` | Zero UI changes required; Server Action signatures stay identical. |
| `src/lib/db/schema.ts`, `supabase/migrations/` | No DB or migration changes in `P1-1`. |
| `src/lib/offline-sync*`, `src/lib/store/*` | Already refactored under `ADR-0003`; client float math (`P2-1`) out of scope. |
| `signOutAction` in `src/app/actions/auth.ts` | Out of scope for `P1-1`. |
| `package.json` `dependencies` / `devDependencies` | Zero new dependencies allowed. |

---

## 5. Numbered Execution Order

1. **Task 1 (Schemas + TDD):** Write `src/lib/__tests__/p1-validations.test.ts` (RED) → create `category.ts` + update `account.ts`, `transaction.ts`, `auth.ts` → verify `4` passed (GREEN).
2. **Task 2 (Server Actions):** Update `categories.ts`, `transactions.ts`, `accounts.ts`, `auth.ts` → verify `grep -rn "revalidatePath('/categories')" src/` returns empty.
3. **Task 3 (Gates + docs):** Run `npm run drift:check && npm test && npm run lint && npm run build:check && npm run build`, update `SESSION_STATE.md` / `audit-remaining-issues.md` / `CHANGELOG.md`, commit with `Spec:` and `Plan:` trailers.

---

## 6. Acceptance Criteria Checklist

- [x] `src/lib/validations/category.ts` created; `account.ts`, `transaction.ts`, `auth.ts` updated per Spec Section 3.
- [x] Zero manual `balance` / `newBalance` / `from_account_id !== to_account_id` / `note.length` / `displayName.trim()` guards remain in the 4 Server Actions.
- [x] `createTransferSchema` accepts `offline_tr_<uuid>` and rejects same-account, non-UUID accounts, invalid dates, `NaN`/`Infinity`, `<= 0`, and `> 1e12`.
- [x] `reorderCategories`, `reorderAccounts`, `deleteCategory` lookup, and `updateUserProfile` (`auth.updateUser`) all inspect and surface `{ error }`.
- [x] `reorderCategories` does NOT error on `0` matched rows for system default categories.
- [x] Zero occurrences of `revalidatePath('/categories')` remain in `src/`; `categories.ts` revalidates `/add`, `/budgets`, `/`, and `/transactions`.
- [x] Zero edits in any file on the "Do Not Touch" list.
- [x] `npm run drift:check`, `npm test` (`0` fail), `npm run lint` (`0` errors), `npm run build:check` (`0` errors), and `npm run build` (`exit 0`) all pass.


