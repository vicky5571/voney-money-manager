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
      icon: '  Coffee  ',
      color: '#10B981',
      type: 'expense',
      scope: 'personal',
    });
    assert.equal(res.success, true);
    if (res.success) {
      assert.equal(res.data.name, 'Coffee');
      assert.equal(res.data.icon, 'Coffee');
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

    assert.equal(
      createTransferSchema.safeParse({
        from_account_id: UUID_A,
        to_account_id: UUID_A,
        amount: 1000,
        transaction_date: '2026-12-20',
      }).success,
      false,
    );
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
