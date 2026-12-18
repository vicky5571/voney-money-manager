import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createQueueStorage } from '@/lib/offline-sync/queue-storage';
import {
  MAX_QUEUE_SIZE,
  TX_QUEUE_KEY,
  DEAD_LETTER_QUEUE_KEY,
  getCorruptBackupKey,
  type OfflineStorage,
} from '@/lib/offline-sync/types';

const CAT_ID = '11111111-1111-4111-8111-111111111111';
const ACC_A = '22222222-2222-4222-8222-222222222222';
const ACC_B = '33333333-3333-4333-8333-333333333333';

function createMemoryStorage(seed: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(seed));
  const events: Array<{ name: string; detail?: Record<string, unknown> }> = [];
  let seq = 0;

  const storage: OfflineStorage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };

  const api = createQueueStorage({
    getStorage: () => storage,
    dispatchEvent: (name, detail) => {
      events.push({ name, detail });
    },
    nowIso: () => '2026-12-18T10:00:00.000Z',
    generateId: () => `00000000-0000-4000-8000-${String(++seq).padStart(12, '0')}`,
  });

  return { map, events, api };
}

describe('createQueueStorage', () => {
  it('validates transaction bounds, assigns UUID, and enforces MAX_QUEUE_SIZE', () => {
    const { api, events } = createMemoryStorage();

    assert.throws(
      () =>
        api.saveOfflineTransaction({
          type: 'expense',
          amount: 0,
          category_id: CAT_ID,
          account_id: ACC_A,
          transaction_date: '2026-12-18',
        }),
      /Invalid amount/,
    );

    const saved = api.saveOfflineTransaction({
      id: 'not-a-uuid',
      type: 'expense',
      amount: 15000,
      category_id: CAT_ID,
      account_id: ACC_A,
      transaction_date: '2026-12-18',
    });
    assert.match(saved.id, /^00000000-0000-4000-8000-000000000001$/);
    assert.equal(saved.is_settled, true);
    assert.equal(api.getOfflineQueueCount(), 1);
    assert.equal(events.at(-1)?.name, 'voney:offline-queue-updated');

    for (let i = 1; i < MAX_QUEUE_SIZE; i++) {
      api.saveOfflineTransaction({
        type: 'expense',
        amount: 1000,
        category_id: CAT_ID,
        account_id: ACC_A,
        transaction_date: '2026-12-18',
      });
    }
    assert.throws(
      () =>
        api.saveOfflineTransaction({
          type: 'expense',
          amount: 1000,
          category_id: CAT_ID,
          account_id: ACC_A,
          transaction_date: '2026-12-18',
        }),
      /Offline queue full/,
    );
  });

  it('uses offline_tr_<uuid> fallback ID and strips _(out|in) suffix on removal', () => {
    const { api } = createMemoryStorage();
    const tr = api.saveOfflineTransfer({
      from_account_id: ACC_A,
      to_account_id: ACC_B,
      amount: 50000,
      transaction_date: '2026-12-18',
    });
    assert.equal(tr.id, 'offline_tr_00000000-0000-4000-8000-000000000001');
    assert.equal(api.getOfflineQueueCount(), 1);

    api.removeOfflineTransfer(`${tr.id}_out`);
    assert.equal(api.getOfflineTransferQueue().length, 0);
    assert.equal(api.getOfflineQueueCount(), 0);
  });

  it('backs up corrupt JSON once without clobbering existing backup on subsequent reads/saves', () => {
    const corruptRaw = '{not-valid-json';
    const { map, events, api } = createMemoryStorage({ [TX_QUEUE_KEY]: corruptRaw });

    assert.deepEqual(api.getOfflineTxQueue(), []);
    assert.equal(map.get(getCorruptBackupKey(TX_QUEUE_KEY)), corruptRaw);
    assert.ok(events.some((e) => e.name === 'voney:offline-queue-corrupted'));

    // Saving a clean entry works and backup remains intact
    api.saveOfflineTransaction({
      type: 'income',
      amount: 25000,
      category_id: CAT_ID,
      account_id: ACC_A,
      transaction_date: '2026-12-18',
    });
    assert.equal(api.getOfflineTxQueue().length, 1);
    assert.equal(map.get(getCorruptBackupKey(TX_QUEUE_KEY)), corruptRaw);

    // Second corruption must NOT overwrite the original backup
    map.set(TX_QUEUE_KEY, '{"second":"corrupt"}');
    assert.deepEqual(api.getOfflineTxQueue(), []);
    assert.equal(map.get(getCorruptBackupKey(TX_QUEUE_KEY)), corruptRaw);
  });

  it('backs up partially invalid queue arrays and still returns valid items', () => {
    const valid = {
      id: '44444444-4444-4444-8444-444444444444',
      type: 'expense',
      amount: 12000,
      category_id: CAT_ID,
      account_id: ACC_A,
      transaction_date: '2026-12-18',
      created_at_local: '2026-12-18T10:00:00.000Z',
    };
    const raw = JSON.stringify([valid, { broken: true }]);
    const { map, api } = createMemoryStorage({ [TX_QUEUE_KEY]: raw });
    const items = api.getOfflineTxQueue();
    assert.equal(items.length, 1);
    assert.equal(items[0]?.id, valid.id);
    assert.equal(map.get(getCorruptBackupKey(TX_QUEUE_KEY)), raw);
  });

  it('caps dead-letter queue at 50 items and supports dismiss and clear', () => {
    const { map, api } = createMemoryStorage();
    for (let i = 0; i < 55; i++) {
      api.saveToDeadLetterQueue({
        id: `dl-${i}`,
        kind: 'transaction',
        item: {
          id: `44444444-4444-4444-8444-${String(i).padStart(12, '0')}`,
          type: 'expense',
          amount: 1000,
          category_id: CAT_ID,
          account_id: ACC_A,
          transaction_date: '2026-12-18',
          created_at_local: '2026-12-18T10:00:00.000Z',
        },
        failed_at: '2026-12-18T10:00:00.000Z',
        error: 'permanent',
        retry_count: 1,
      });
    }
    assert.equal(api.getDeadLetterCount(), 50);
    api.dismissDeadLetterItem('dl-54');
    assert.equal(api.getDeadLetterCount(), 49);
    api.clearDeadLetterQueue();
    assert.equal(api.getDeadLetterCount(), 0);
    assert.equal(map.get(DEAD_LETTER_QUEUE_KEY), undefined);
  });

  it('invalidates cached queue count on invalidateCache and local mutations', () => {
    const { map, api } = createMemoryStorage();
    assert.equal(api.getOfflineQueueCount(), 0);

    const externalItem = {
      id: '44444444-4444-4444-8444-444444444444',
      type: 'expense',
      amount: 12000,
      category_id: CAT_ID,
      account_id: ACC_A,
      transaction_date: '2026-12-18',
      created_at_local: '2026-12-18T10:00:00.000Z',
    };
    map.set(TX_QUEUE_KEY, JSON.stringify([externalItem]));
    assert.equal(api.getOfflineQueueCount(), 0);

    api.invalidateCache();
    assert.equal(api.getOfflineQueueCount(), 1);
  });
});
