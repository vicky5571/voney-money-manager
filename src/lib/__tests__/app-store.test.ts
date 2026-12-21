import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAddTransaction,
  applyAddTransfer,
  applyDeleteTransaction,
  applyDeleteTransfer,
  applyMarkTransactionSynced,
  applySettleTransaction,
} from '@/lib/store/optimistic-reducers';
import { applyRehydrateOfflineQueue } from '@/lib/store/rehydrate-reducer';
import type { AppStoreData } from '@/lib/store/store-types';

function emptyState(overrides: Partial<AppStoreData> = {}): AppStoreData {
  return {
    txCache: {},
    summaryCache: {},
    healthCache: {},
    countsCache: {},
    dashboardTotalBalance: null,
    dashboardIncome: null,
    dashboardExpense: null,
    ...overrides,
  };
}

describe('optimistic-reducers', () => {
  it('preserves dashboardTotalBalance === null on optimisticAddTransaction and updates non-null balance when settled', () => {
    const s0 = emptyState();
    const p1 = applyAddTransaction(
      s0,
      {
        id: 'tx-1',
        type: 'expense',
        amount: 50000,
        note: 'lunch',
        transaction_date: '2026-12-18',
        categories: { name: 'Food', icon: 'Utensils', color: '#10B981' },
        accounts: { name: 'Cash' },
      },
      { monthKeyNow: '12-2026', nowIso: '2026-12-18T10:00:00.000Z' },
    );
    assert.equal(p1.dashboardTotalBalance, null);
    assert.equal(p1.txCache?.['12-2026']?.[0]?.affectsCache, true);
    assert.deepEqual(p1.summaryCache?.['12-2026'], { income: 0, expense: 50000, net: -50000 });

    const s1 = emptyState({
      dashboardTotalBalance: 200000,
      dashboardIncome: 500000,
      dashboardExpense: 100000,
    });
    const p2 = applyAddTransaction(
      s1,
      {
        id: 'tx-unsettled',
        type: 'expense',
        amount: 25000,
        note: null,
        transaction_date: '2026-11-05',
        is_settled: false,
        categories: null,
        accounts: null,
      },
      { monthKeyNow: '12-2026', nowIso: '2026-12-18T10:00:00.000Z' },
    );
    assert.equal(p2.dashboardTotalBalance, 200000);
    assert.equal(p2.dashboardIncome, 500000);
    assert.equal(p2.dashboardExpense, 100000);
  });

  it('guards optimisticSettleTransaction against null balance and double-settle', () => {
    const base = emptyState({
      dashboardTotalBalance: 100000,
      txCache: {
        '12-2026': [
          {
            id: 'tx-1',
            type: 'expense',
            amount: 30000,
            note: null,
            transaction_date: '2026-12-18',
            created_at: '2026-12-18T10:00:00.000Z',
            is_settled: false,
            categories: null,
            accounts: null,
          },
        ],
      },
    });

    const first = { ...base, ...applySettleTransaction(base, 'tx-1', 30000, 'expense') };
    assert.equal(first.dashboardTotalBalance, 70000);
    assert.equal(first.txCache['12-2026'][0].is_settled, true);

    const second = { ...first, ...applySettleTransaction(first, 'tx-1', 30000, 'expense') };
    assert.equal(second.dashboardTotalBalance, 70000);

    const nullBal = { ...base, dashboardTotalBalance: null };
    const settledNull = applySettleTransaction(nullBal, 'tx-1', 30000, 'expense');
    assert.equal(settledNull.dashboardTotalBalance, null);
  });

  it('marks rehydrated items affectsCache: false so deleting/quarantining them does not subtract phantom totals', () => {
    const base = emptyState({
      dashboardTotalBalance: 500000,
      dashboardIncome: 800000,
      dashboardExpense: 100000,
      summaryCache: { '12-2026': { income: 800000, expense: 100000, net: 700000 } },
    });

    const rehydrated = {
      ...base,
      ...applyRehydrateOfflineQueue(
        base,
        [
          {
            id: 'rehyd-1',
            type: 'expense',
            amount: 75000,
            category_id: 'c1',
            account_id: 'a1',
            transaction_date: '2026-12-18',
          },
        ],
        [],
        { nowIso: '2026-12-18T10:00:00.000Z' },
      ),
    };
    assert.equal(rehydrated.txCache['12-2026'][0].affectsCache, false);
    assert.equal(rehydrated.dashboardTotalBalance, 500000);

    const afterDelete = {
      ...rehydrated,
      ...applyDeleteTransaction(rehydrated, 'rehyd-1', '12-2026', { monthKeyNow: '12-2026' }),
    };
    assert.equal(afterDelete.txCache['12-2026'].length, 0);
    assert.equal(afterDelete.dashboardTotalBalance, 500000);
    assert.equal(afterDelete.dashboardExpense, 100000);
    assert.deepEqual(afterDelete.summaryCache['12-2026'], {
      income: 800000,
      expense: 100000,
      net: 700000,
    });
  });

  it('reverses totals on deleting an optimistically added item and handles transfer lifecycle', () => {
    const s0 = emptyState({
      dashboardTotalBalance: 300000,
      dashboardIncome: 300000,
      dashboardExpense: 0,
      summaryCache: { '12-2026': { income: 300000, expense: 0, net: 300000 } },
    });
    const added = {
      ...s0,
      ...applyAddTransaction(
        s0,
        {
          id: 'opt-1',
          type: 'expense',
          amount: 40000,
          note: null,
          transaction_date: '2026-12-18',
          categories: null,
          accounts: null,
        },
        { monthKeyNow: '12-2026', nowIso: '2026-12-18T10:00:00.000Z' },
      ),
    };
    assert.equal(added.dashboardTotalBalance, 260000);

    const deleted = {
      ...added,
      ...applyDeleteTransaction(added, 'opt-1', '12-2026', { monthKeyNow: '12-2026' }),
    };
    assert.equal(deleted.dashboardTotalBalance, 300000);
    assert.equal(deleted.dashboardExpense, 0);

    const withTransfer = {
      ...deleted,
      ...applyAddTransfer(
        deleted,
        {
          id: 'offline_tr_1',
          fromAccount: { id: 'a1', name: 'BCA' },
          toAccount: { id: 'a2', name: 'GoPay' },
          amount: 100000,
          transaction_date: '2026-12-18',
        },
        { nowIso: '2026-12-18T10:00:00.000Z' },
      ),
    };
    assert.equal(withTransfer.txCache['12-2026'].length, 2);

    const synced = {
      ...withTransfer,
      ...applyMarkTransactionSynced(withTransfer, 'offline_tr_1'),
    };
    assert.equal(synced.txCache['12-2026'][0].isPending, false);
    assert.equal(synced.txCache['12-2026'][1].isPending, false);

    const cleaned = {
      ...synced,
      ...applyDeleteTransfer(synced, 'offline_tr_1', '12-2026'),
    };
    assert.equal(cleaned.txCache['12-2026'].length, 0);
  });

  it('preserves affectsCache: true when rehydrating an item already added optimistically', () => {
    const s0 = emptyState({ dashboardTotalBalance: 100000 });
    const added = {
      ...s0,
      ...applyAddTransaction(
        s0,
        {
          id: 'dup-1',
          type: 'expense',
          amount: 10000,
          note: null,
          transaction_date: '2026-12-18',
          categories: null,
          accounts: null,
        },
        { monthKeyNow: '12-2026', nowIso: '2026-12-18T10:00:00.000Z' },
      ),
    };
    const rehydrated = applyRehydrateOfflineQueue(added, [
      {
        id: 'dup-1',
        type: 'expense',
        amount: 10000,
        category_id: 'c1',
        account_id: 'a1',
        transaction_date: '2026-12-18',
      },
    ]);
    assert.deepEqual(rehydrated, {});
    assert.equal(added.txCache['12-2026'][0].affectsCache, true);
  });

  it('preserves dashboardTotalBalance === null when deleting a cached transaction', () => {
    const s0 = emptyState({
      dashboardTotalBalance: null,
      txCache: {
        '12-2026': [
          {
            id: 'tx-null',
            type: 'expense',
            amount: 20000,
            note: null,
            transaction_date: '2026-12-18',
            created_at: '2026-12-18T10:00:00.000Z',
            is_settled: true,
            affectsCache: true,
            categories: null,
            accounts: null,
          },
        ],
      },
    });
    const deleted = applyDeleteTransaction(s0, 'tx-null', '12-2026', { monthKeyNow: '12-2026' });
    assert.equal(deleted.dashboardTotalBalance, null);
    assert.equal(deleted.txCache?.['12-2026']?.length, 0);
  });

  it('avoids floating-point drift across add, settle, and delete via integer cents', () => {
    const s0 = emptyState({
      dashboardTotalBalance: 0.1,
      dashboardIncome: 0.1,
      dashboardExpense: 0.1,
      summaryCache: { '12-2026': { income: 0.1, expense: 0.1, net: 0 } },
    });
    const added = {
      ...s0,
      ...applyAddTransaction(
        s0,
        {
          id: 'flt-1',
          type: 'income',
          amount: 0.2,
          note: null,
          transaction_date: '2026-12-18',
          categories: null,
          accounts: null,
        },
        { monthKeyNow: '12-2026', nowIso: '2026-12-18T10:00:00.000Z' },
      ),
    };
    assert.equal(added.dashboardTotalBalance, 0.3);
    assert.equal(added.dashboardIncome, 0.3);
    assert.deepEqual(added.summaryCache['12-2026'], { income: 0.3, expense: 0.1, net: 0.2 });

    const withUnsettled = {
      ...added,
      ...applyAddTransaction(
        added,
        {
          id: 'flt-2',
          type: 'expense',
          amount: 0.1,
          note: null,
          transaction_date: '2026-12-18',
          is_settled: false,
          categories: null,
          accounts: null,
        },
        { monthKeyNow: '12-2026', nowIso: '2026-12-18T10:00:00.000Z' },
      ),
    };
    const settled = {
      ...withUnsettled,
      ...applySettleTransaction(withUnsettled, 'flt-2', 0.1, 'expense'),
    };
    assert.equal(settled.dashboardTotalBalance, 0.2);
    assert.deepEqual(settled.summaryCache['12-2026'], { income: 0.3, expense: 0.2, net: 0.1 });

    const deleted = {
      ...settled,
      ...applyDeleteTransaction(settled, 'flt-1', '12-2026', { monthKeyNow: '12-2026' }),
    };
    assert.equal(deleted.dashboardTotalBalance, 0);
    assert.equal(deleted.dashboardIncome, 0.1);
    assert.deepEqual(deleted.summaryCache['12-2026'], { income: 0.1, expense: 0.2, net: -0.1 });
  });
});
