# Server Action Zod Validation & Error-Handling Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Centralize Zod v4 runtime validation across `categories.ts`, `transactions.ts` (`createTransfer`), `accounts.ts`, and `auth.ts` (`updateUserProfile`), surface all discarded `{ error }` returns, replace dead `revalidatePath('/categories')` with `'/'` and `'/transactions'`, and add deterministic `tsx --test` schema coverage.

**Architecture:** Create `src/lib/validations/category.ts`, extend `account.ts`, `transaction.ts`, and `auth.ts`, then rewire the 4 Server Actions without changing any action parameter/return signatures or touching UI components or database migrations.

**Tech Stack:** TypeScript 5.x (strict), Zod v4 (`^4.4.3`), Next.js 16.3.1 Server Actions, `@supabase/ssr`, Node.js native test runner (`tsx --test`, zero new dependencies).

**Spec:** [2026-12-20-server-action-validation-errors-design.md](../specs/2026-12-20-server-action-validation-errors-design.md)  
**Handover:** [2026-12-20-server-action-validation-errors.md](../../handovers/2026-12-20-server-action-validation-errors.md)

## Global Constraints

- Zero new entries in `package.json` `dependencies` or `devDependencies`.
- Zero DB migrations, RLS changes, or UI component edits.
- Strict TypeScript (`tsc --noEmit` 0 errors, no `any` types).
- Keep `createTransferSchema.id` accepting `offline_tr_<uuid>` (`z.string().min(1).max(100).optional()`) — do NOT use `.uuid()`.
- Keep `reorderCategories` succeeding when `0` rows match (system default categories have `user_id IS NULL`); only fail on actual DB `{ error }`.
- Follow Zod v4 syntax matching `src/lib/validations/recurring.ts` (avoid deprecated Zod v3 options).

---

### Task 1: Add & Extend Zod Schemas (`src/lib/validations/`) with TDD Tests

**Files:**
- Create: `src/lib/validations/category.ts`
- Modify: `src/lib/validations/account.ts` (`lines 1-11`)
- Modify: `src/lib/validations/transaction.ts` (`lines 1-18`)
- Modify: `src/lib/validations/auth.ts` (`lines 48-78`)
- Test: `src/lib/__tests__/p1-validations.test.ts`

**Interfaces:**
- Produces:
  - `categorySchema`, `categoryIdSchema`, `reorderCategoriesSchema`, `CategoryInput` (`src/lib/validations/category.ts`)
  - Updated `createAccountSchema`, `updateAccountSchema`, `reorderAccountsSchema`, `adjustBalanceSchema`, `CreateAccountInput`, `UpdateAccountInput`, `AdjustBalanceInput` (`src/lib/validations/account.ts`)
  - Updated `createTransactionSchema`, plus `createTransferSchema`, `CreateTransferInput` (`src/lib/validations/transaction.ts`)
  - `updateProfileSchema`, `UpdateProfileInput` (`src/lib/validations/auth.ts`)

- [x] **Step 1: Write failing tests in `src/lib/__tests__/p1-validations.test.ts`**

```ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  categoryIdSchema,
  categorySchema,
  reorderCategoriesSchema,
} from '@/lib/validations/category';
import {
  adjustBalanceSchema,
  createAccountSchema,
  reorderAccountsSchema,
  updateAccountSchema,
} from '@/lib/validations/account';
import {
  createTransactionSchema,
  createTransferSchema,
} from '@/lib/validations/transaction';
import { updateProfileSchema } from '@/lib/validations/auth';

const UUID_A = '11111111-1111-4111-8111-111111111111';
const UUID_B = '22222222-2222-4222-8222-222222222222';
const UUID_C = '33333333-3333-4333-8333-333333333333';

describe('category validation schemas', () => {
  it('accepts valid category input and trims name/icon', () => {
    const res = categorySchema.safeParse({
      name: '  Coffee  ',
      icon: 'Coffee',
      color: '#10B981',
      type: 'expense',
      scope: 'personal',
    });
    assert.equal(res.success, true);
    if (res.success) {
      assert.equal(res.data.name, 'Coffee');
    }
  });

  it('rejects blank/oversized name, non-hex color, bad icon, and invalid UUIDs', () => {
    assert.equal(
      categorySchema.safeParse({ name: '   ', icon: 'Coffee', color: '#10B981', type: 'expense' }).success,
      false,
    );
    assert.equal(
      categorySchema.safeParse({ name: 'a'.repeat(51), icon: 'Coffee', color: '#10B981', type: 'expense' }).success,
      false,
    );
    assert.equal(
      categorySchema.safeParse({ name: 'Food', icon: 'Coffee', color: 'red;background:url(x)', type: 'expense' }).success,
      false,
    );
    assert.equal(
      categorySchema.safeParse({ name: 'Food', icon: '../bad', color: '#10B981', type: 'expense' }).success,
      false,
    );
    assert.equal(categoryIdSchema.safeParse('not-a-uuid').success, false);
    assert.equal(reorderCategoriesSchema.safeParse([UUID_A, 'bad']).success, false);
    assert.equal(reorderCategoriesSchema.safeParse([UUID_A, UUID_B]).success, true);
  });
});

describe('account validation schemas', () => {
  it('trims account name, validates balance bounds, and omits balance on updateAccountSchema', () => {
    assert.equal(createAccountSchema.safeParse({ name: '   ', type: 'cash' }).success, false);
    const ok = createAccountSchema.safeParse({ name: '  BCA  ', type: 'bank', balance: 50000 });
    assert.equal(ok.success, true);
    if (ok.success) {
      assert.equal(ok.data.name, 'BCA');
      assert.equal(ok.data.balance, 50000);
    }
    assert.equal(createAccountSchema.safeParse({ name: 'BCA', type: 'bank', balance: -1 }).success, false);
    assert.equal(createAccountSchema.safeParse({ name: 'BCA', type: 'bank', balance: Number.NaN }).success, false);
    assert.equal(createAccountSchema.safeParse({ name: 'BCA', type: 'bank', balance: 1e13 }).success, false);

    const updated = updateAccountSchema.safeParse({ name: 'Cash', type: 'cash', balance: 999 });
    assert.equal(updated.success, true);
    if (updated.success) {
      assert.equal('balance' in updated.data, false);
    }

    assert.equal(reorderAccountsSchema.safeParse([UUID_A, 'bad']).success, false);
    assert.equal(adjustBalanceSchema.safeParse({ accountId: UUID_A, newBalance: 0 }).success, true);
    assert.equal(adjustBalanceSchema.safeParse({ accountId: 'bad', newBalance: 0 }).success, false);
    assert.equal(adjustBalanceSchema.safeParse({ accountId: UUID_A, newBalance: Number.POSITIVE_INFINITY }).success, false);
  });
});

describe('transaction & transfer validation schemas', () => {
  it('accepts offline_tr_<uuid> transfer IDs and rejects invalid transfer payloads', () => {
    const ok = createTransferSchema.safeParse({
      id: `offline_tr_${UUID_C}`,
      from_account_id: UUID_A,
      to_account_id: UUID_B,
      amount: 100000,
      transaction_date: '2026-12-20',
      note: 'Top up',
    });
    assert.equal(ok.success, true);

    // Same account rejected
    assert.equal(
      createTransferSchema.safeParse({
        from_account_id: UUID_A,
        to_account_id: UUID_A,
        amount: 1000,
        transaction_date: '2026-12-20',
      }).success,
      false,
    );
    // Bad date, non-UUID account, non-positive / NaN / oversized amount
    assert.equal(
      createTransferSchema.safeParse({
        from_account_id: UUID_A,
        to_account_id: UUID_B,
        amount: 1000,
        transaction_date: '20-12-2026',
      }).success,
      false,
    );
    assert.equal(
      createTransferSchema.safeParse({
        from_account_id: 'bad',
        to_account_id: UUID_B,
        amount: 1000,
        transaction_date: '2026-12-20',
      }).success,
      false,
    );
    assert.equal(
      createTransferSchema.safeParse({
        from_account_id: UUID_A,
        to_account_id: UUID_B,
        amount: 1e13,
        transaction_date: '2026-12-20',
      }).success,
      false,
    );
    assert.equal(
      createTransferSchema.safeParse({
        from_account_id: UUID_A,
        to_account_id: UUID_B,
        amount: Number.NaN,
        transaction_date: '2026-12-20',
      }).success,
      false,
    );
    // Transaction date tightened to YYYY-MM-DD
    assert.equal(
      createTransactionSchema.safeParse({
        type: 'expense',
        amount: 1000,
        category_id: UUID_A,
        account_id: UUID_B,
        transaction_date: 'yesterday',
      }).success,
      false,
    );
  });
});

describe('auth profile validation schema', () => {
  it('trims valid display name and rejects blank or >60 char values', () => {
    const ok = updateProfileSchema.safeParse({ displayName: '  Vicky  ' });
    assert.equal(ok.success, true);
    if (ok.success) assert.equal(ok.data.displayName, 'Vicky');

    assert.equal(updateProfileSchema.safeParse({ displayName: '   ' }).success, false);
    assert.equal(updateProfileSchema.safeParse({ displayName: 'a'.repeat(61) }).success, false);
  });
});
```

- [x] **Step 2: Run test to verify failure**

Run: `npx tsx --test src/lib/__tests__/p1-validations.test.ts`  
Expected: FAIL (`Cannot find module '@/lib/validations/category'`).

- [x] **Step 3: Create `category.ts` and update `account.ts`, `transaction.ts`, and `auth.ts`**

`src/lib/validations/category.ts`:
```ts
import { z } from 'zod';

export const categorySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Category name is required')
    .max(50, 'Category name must be 50 characters or less'),
  icon: z
    .string()
    .trim()
    .min(1, 'Icon is required')
    .max(40, 'Icon name is too long')
    .regex(/^[A-Za-z0-9]+$/, 'Invalid icon name'),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Invalid hex color'),
  type: z.enum(['income', 'expense']),
  scope: z.enum(['personal', 'business']).optional(),
});

export const categoryIdSchema = z.string().uuid('Invalid category ID');
export const reorderCategoriesSchema = z.array(categoryIdSchema);

export type CategoryInput = z.infer<typeof categorySchema>;
```

`src/lib/validations/account.ts`:
```ts
import { z } from 'zod';

export const createAccountSchema = z.object({
  name: z.string().trim().min(1, 'Account name is required').max(50),
  type: z.enum(['cash', 'bank', 'e-wallet']),
  icon: z.string().optional(),
  balance: z
    .number()
    .finite('Invalid balance')
    .min(0, 'Invalid balance')
    .max(1e12, 'Invalid balance')
    .optional(),
});

export const updateAccountSchema = createAccountSchema.omit({ balance: true });
export const reorderAccountsSchema = z.array(z.string().uuid('Invalid account ID'));

export const adjustBalanceSchema = z.object({
  accountId: z.string().uuid('Invalid account ID'),
  newBalance: z
    .number()
    .finite('Please enter a valid balance')
    .min(0, 'Please enter a valid balance')
    .max(1e12, 'Please enter a valid balance'),
  note: z.string().max(200, 'Note must be 200 characters or less').optional(),
});

export type CreateAccountInput = z.infer<typeof createAccountSchema>;
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;
export type AdjustBalanceInput = z.infer<typeof adjustBalanceSchema>;
```

`src/lib/validations/transaction.ts`:
```ts
import { z } from 'zod';

export const createTransactionSchema = z.object({
  id: z.string().uuid().optional(),
  type: z.enum(['income', 'expense']),
  amount: z.number().positive('Amount must be greater than 0'),
  category_id: z.string().uuid('Please select a category'),
  account_id: z.string().uuid('Please select an account'),
  transaction_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid transaction date (YYYY-MM-DD)'),
  note: z.string().max(200, 'Note must be 200 characters or less').optional(),
  is_settled: z.boolean().optional(),
});

export const updateTransactionSchema = createTransactionSchema;

export const createTransferSchema = z
  .object({
    // Offline transfers intentionally use `offline_tr_<uuid>` mapped via toDeterministicUuid()
    id: z.string().min(1).max(100).optional(),
    from_account_id: z.string().uuid('Please select a source account'),
    to_account_id: z.string().uuid('Please select a destination account'),
    amount: z
      .number()
      .finite('Invalid transfer amount')
      .positive('Transfer amount must be greater than 0')
      .max(1e12, 'Transfer amount is too large'),
    transaction_date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid transaction date (YYYY-MM-DD)'),
    note: z.string().max(200, 'Note must be 200 characters or less').optional(),
  })
  .refine((d) => d.from_account_id !== d.to_account_id, {
    message: 'Source and destination accounts must be different',
    path: ['to_account_id'],
  });

export type CreateTransactionInput = z.infer<typeof createTransactionSchema>;
export type UpdateTransactionInput = z.infer<typeof updateTransactionSchema>;
export type CreateTransferInput = z.infer<typeof createTransferSchema>;
```

`src/lib/validations/auth.ts` (append before `canUnlinkProvider`):
```ts
export const updateProfileSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, 'Display name cannot be empty')
    .max(60, 'Display name must be 60 characters or less'),
});

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
```

- [x] **Step 4: Run test to verify pass**

Run: `npx tsx --test src/lib/__tests__/p1-validations.test.ts`  
Expected: PASS (`4` tests, `0` failures).

---

### Task 2: Rewire Server Actions & Surface All `{ error }` Returns

**Files:**
- Modify: `src/app/actions/categories.ts` (`lines 1-152`)
- Modify: `src/app/actions/transactions.ts` (`lines 7, 417-462`)
- Modify: `src/app/actions/accounts.ts` (`lines 5-8, 44-70, 120-165`)
- Modify: `src/app/actions/auth.ts` (`lines 1-15, 66-102`)

- [x] **Step 1: Update `src/app/actions/categories.ts`**

- Import `{ categoryIdSchema, categorySchema, reorderCategoriesSchema } from '@/lib/validations/category';`.
- Replace `revalidatePath('/categories')` in all 4 mutations with:
  ```ts
  revalidatePath('/');
  revalidatePath('/transactions');
  ```
- `createCategory`: validate via `categorySchema.safeParse(formData)`, throw `parsed.error.issues[0]?.message || 'Invalid category input'` on failure, insert `parsed.data` (`name`, `icon`, `color`, `type`, `scope: parsed.data.scope ?? 'personal'`).
- `updateCategory`: validate `id` via `categoryIdSchema.safeParse(id)` and `formData` via `categorySchema.safeParse(formData)`, update from `parsed.data` (`scope` included only when `parsed.data.scope !== undefined`).
- `deleteCategory`: validate `id` via `categoryIdSchema.safeParse(id)`; check `{ data: existing, error: lookupError }` and throw `lookupError` **before** `if (!existing || existing.is_default || existing.user_id !== user.id)`.
- `reorderCategories`: validate `orderedIds` via `reorderCategoriesSchema.safeParse(orderedIds)`; inspect `const results = await Promise.all(updates); const firstError = results.find((r) => r.error)?.error; if (firstError) throw firstError;`.

- [x] **Step 2: Update `createTransfer` in `src/app/actions/transactions.ts`**

- Import `createTransferSchema` alongside `createTransactionSchema` from `@/lib/validations/transaction`.
- Replace lines `431–454` manual checks with:
  ```ts
  const parsed = createTransferSchema.safeParse(formData);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message || "Invalid transfer input");
  }
  const valid = parsed.data;

  const outId = valid.id ? toDeterministicUuid(`${valid.id}_out`) : undefined;
  const inId = valid.id ? toDeterministicUuid(`${valid.id}_in`) : undefined;

  await createTransferAtomic(supabase, {
    fromAccountId: valid.from_account_id,
    toAccountId: valid.to_account_id,
    amount: valid.amount,
    transactionDate: valid.transaction_date,
    note: valid.note,
    outTxId: outId,
    inTxId: inId,
  });
  ```
- Return `{ success: true, id: valid.id }`.

- [x] **Step 3: Update `src/app/actions/accounts.ts`**

- Import `adjustBalanceSchema` and `reorderAccountsSchema` alongside `createAccountSchema`, `updateAccountSchema`.
- `createAccount`: pass `formData` into `createAccountSchema.safeParse(formData)`, remove manual `balance` `if` block (`lines 51–57`), insert `balance: parsed.data.balance ?? 0`.
- `reorderAccounts`: validate `orderedIds` via `reorderAccountsSchema.safeParse(orderedIds)`; capture `const results = await Promise.all(updates); const firstError = results.find((r) => r.error)?.error; if (firstError) throw firstError;`.
- `adjustAccountBalance`: validate `{ accountId, newBalance, note }` via `adjustBalanceSchema.safeParse({ accountId, newBalance, note })`, remove manual `newBalance` `if` block (`lines 153–155`), pass `parsed.data` fields into `adjustAccountBalanceInTx`.

- [x] **Step 4: Update `updateUserProfile` in `src/app/actions/auth.ts`**

- Import `updateProfileSchema` from `@/lib/validations/auth`.
- Replace lines `79–87` with:
  ```ts
  const parsed = updateProfileSchema.safeParse({ displayName });
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message || 'Invalid display name',
    };
  }
  const trimmed = parsed.data.displayName;

  // 1. Update Auth metadata
  const { error: authError } = await supabase.auth.updateUser({
    data: { display_name: trimmed },
  });
  if (authError) {
    return { success: false, error: authError.message };
  }
  ```

- [x] **Step 5: Verify no dead `/categories` revalidation remains**

Run: `grep -rn "revalidatePath('/categories')" src/ || echo "clean"`  
Expected: `clean`.

---

### Task 3: Full Verification Gates & Tracking Doc Sync

**Files:**
- Modify: `docs/SESSION_STATE.md`, `docs/audit-remaining-issues.md`, `CHANGELOG.md`

- [x] **Step 1: Run all mandatory verification gates**

```bash
npm run drift:check
npm test
npm run lint
npm run build:check
npm run build
```
Expected: `drift:check` `✅ No drift detected`, `npm test` `0` failures (`3` env-gated skips in `rls.test.ts`), `lint` `0` errors, `build:check` `0` errors, `build` `exit 0`.

- [x] **Step 2: Update `docs/SESSION_STATE.md`, `docs/audit-remaining-issues.md`, and `CHANGELOG.md`, then commit**

Commit trailer:
```text
Spec: docs/superpowers/specs/2026-12-20-server-action-validation-errors-design.md
Plan: docs/superpowers/plans/2026-12-20-server-action-validation-errors.md
```

