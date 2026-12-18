import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createQueueStorage } from '@/lib/offline-sync/queue-storage';
import { createSyncRunner, isPermanentError } from '@/lib/offline-sync/sync-runner';
import type { OfflineStorage, SyncRunnerDeps } from '@/lib/offline-sync/types';

const CAT_ID = '11111111-1111-4111-8111-111111111111';
const ACC_A = '22222222-2222-4222-8222-222222222222';
const ACC_B = '33333333-3333-4333-8333-333333333333';

function setupRunner(overrides: Partial<SyncRunnerDeps> = {}) {
  const map = new Map<string, string>();
  const events: Array<{ name: string; detail?: Record<string, unknown> }> = [];
  const storeCalls: string[] = [];
  let online = true;
  let seq = 0;

  const storageObj: OfflineStorage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };

  const storage = createQueueStorage({
    getStorage: () => storageObj,
    dispatchEvent: (name, detail) => events.push({ name, detail }),
    nowIso: () => '2026-12-18T10:00:00.000Z',
    generateId: () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`,
  });

  const runner = createSyncRunner({
    storage,
    isOnline: () => online,
    dispatchEvent: (name, detail) => events.push({ name, detail }),
    nowIso: () => '2026-12-18T10:00:00.000Z',
    createTransaction: async (input) => ({ id: input.id }),
    createTransfer: async () => ({ success: true }),
    store: {
      markTransactionSynced: (id, realId) => storeCalls.push(`sync:${id}:${realId ?? ''}`),
      revertTransaction: (id, monthKey) => storeCalls.push(`revertTx:${id}:${monthKey}`),
      revertTransfer: (id, monthKey) => storeCalls.push(`revertTr:${id}:${monthKey}`),
    },
    ...overrides,
  });

  return {
    storage,
    events,
    storeCalls,
    runner,
    setOnline: (v: boolean) => {
      online = v;
    },
  };
}

describe('createSyncRunner', () => {
  it('returns offline error without touching queue or retries', async () => {
    const { storage, runner, setOnline } = setupRunner();
    storage.saveOfflineTransaction({
      type: 'expense',
      amount: 1000,
      category_id: CAT_ID,
      account_id: ACC_A,
      transaction_date: '2026-12-18',
    });
    setOnline(false);

    const res = await runner.syncOfflineQueue();
    assert.deepEqual(res, { syncedCount: 0, errors: ['Device is offline'] });
    assert.equal(storage.getOfflineTxQueue()[0]?.retry_count, undefined);
  });

  it('returns cleanly without emitting voney:offline-synced when queues are empty', async () => {
    const { runner, events } = setupRunner();
    const res = await runner.syncOfflineQueue();
    assert.deepEqual(res, { syncedCount: 0, errors: [] });
    assert.equal(events.filter((e) => e.name === 'voney:offline-synced').length, 0);
  });

  it('does NOT burn retries on transiently failing item when another item succeeds in the same pass', async () => {
    const attempts = new Map<string, number>();
    const { storage, runner, events } = setupRunner({
      createTransaction: async (input) => {
        const id = input.id!;
        attempts.set(id, (attempts.get(id) ?? 0) + 1);
        if (input.note === 'flaky') throw new Error('Network timeout');
        return { id };
      },
    });

    const flaky = storage.saveOfflineTransaction({
      type: 'expense',
      amount: 1000,
      category_id: CAT_ID,
      account_id: ACC_A,
      transaction_date: '2026-12-18',
      note: 'flaky',
    });
    storage.saveOfflineTransaction({
      type: 'expense',
      amount: 2000,
      category_id: CAT_ID,
      account_id: ACC_A,
      transaction_date: '2026-12-18',
      note: 'ok',
    });

    const res = await runner.syncOfflineQueue();
    assert.equal(res.syncedCount, 1);
    assert.equal(attempts.get(flaky.id), 1);
    assert.equal(storage.getOfflineTxQueue().length, 1);
    assert.equal(storage.getOfflineTxQueue()[0]?.retry_count, 1);
    assert.equal(storage.getDeadLetterCount(), 0);
    assert.equal(events.filter((e) => e.name === 'voney:offline-synced').length, 1);
  });

  it('syncs a newly enqueued item mid-pass without re-attempting the failed item', async () => {
    const attempts: string[] = [];
    const storageRef: { current?: ReturnType<typeof createQueueStorage> } = {};
    const { storage, runner } = setupRunner({
      createTransaction: async (input) => {
        attempts.push(input.note ?? '');
        if (input.note === 'flaky') {
          storageRef.current?.saveOfflineTransaction({
            type: 'expense',
            amount: 3000,
            category_id: CAT_ID,
            account_id: ACC_A,
            transaction_date: '2026-12-18',
            note: 'new-mid-pass',
          });
          throw new Error('503 Service Unavailable');
        }
        return { id: input.id };
      },
    });
    storageRef.current = storage;

    storage.saveOfflineTransaction({
      type: 'expense',
      amount: 1000,
      category_id: CAT_ID,
      account_id: ACC_A,
      transaction_date: '2026-12-18',
      note: 'flaky',
    });

    const res = await runner.syncOfflineQueue();
    assert.deepEqual(attempts, ['flaky', 'new-mid-pass']);
    assert.equal(res.syncedCount, 1);
    assert.equal(storage.getOfflineTxQueue().length, 1);
    assert.equal(storage.getOfflineTxQueue()[0]?.retry_count, 1);
  });

  it('quarantines permanent errors immediately and reverts optimistic store', async () => {
    const { storage, runner, storeCalls } = setupRunner({
      createTransaction: async () => {
        throw new Error('Account not found');
      },
      createTransfer: async () => {
        throw new Error('violates foreign key constraint 23503');
      },
    });

    const tx = storage.saveOfflineTransaction({
      type: 'expense',
      amount: 5000,
      category_id: CAT_ID,
      account_id: ACC_A,
      transaction_date: '2026-12-18',
    });
    const tr = storage.saveOfflineTransfer({
      from_account_id: ACC_A,
      to_account_id: ACC_B,
      amount: 9000,
      transaction_date: '2026-12-18',
    });

    const res = await runner.syncOfflineQueue();
    assert.equal(res.syncedCount, 0);
    assert.equal(storage.getOfflineQueueCount(), 0);
    assert.equal(storage.getDeadLetterCount(), 2);
    assert.ok(storeCalls.includes(`revertTx:${tx.id}:12-2026`));
    assert.ok(storeCalls.includes(`revertTr:${tr.id}:12-2026`));
    assert.equal(isPermanentError('23503'), true);
    assert.equal(isPermanentError('network timeout'), false);
  });

  it('deduplicates concurrent calls via mutex and stops without burning retries if offline mid-pass', async () => {
    let calls = 0;
    const setOfflineFn: { current?: (v: boolean) => void } = {};
    const { storage, runner, setOnline } = setupRunner({
      createTransaction: async () => {
        calls++;
        setOfflineFn.current?.(false);
        throw new Error('Failed to fetch');
      },
    });
    setOfflineFn.current = setOnline;

    storage.saveOfflineTransaction({
      type: 'expense',
      amount: 1000,
      category_id: CAT_ID,
      account_id: ACC_A,
      transaction_date: '2026-12-18',
    });
    storage.saveOfflineTransaction({
      type: 'expense',
      amount: 2000,
      category_id: CAT_ID,
      account_id: ACC_A,
      transaction_date: '2026-12-18',
    });

    const [a, b] = await Promise.all([runner.syncOfflineQueue(), runner.syncOfflineQueue()]);
    assert.deepEqual(a, b);
    assert.equal(calls, 1);
    assert.equal(storage.getOfflineTxQueue()[0]?.retry_count, undefined);
    assert.equal(storage.getOfflineTxQueue()[1]?.retry_count, undefined);
  });
});
