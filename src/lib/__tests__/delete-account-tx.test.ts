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
