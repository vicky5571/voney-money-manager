# Offline Sync & Optimistic Store Testability Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Decompose `src/lib/offline-sync.ts` and `src/lib/store/use-app-store.ts` into `<= 250 LOC` DI-friendly modules, fix the 6 verified correctness bugs, add deterministic `tsx --test` suites, migrate `auth-validation.test.ts` and `financial-health.test.ts` to `node:test`, and safely gate destructive live RLS tests.

**Architecture:** Extract pure, browser-independent helper modules (`src/lib/offline-sync/types.ts`, `queue-storage.ts`, `sync-runner.ts`, `src/lib/store/store-types.ts`, `optimistic-reducers.ts`, `rehydrate-reducer.ts`) while keeping `src/lib/offline-sync.ts` and `src/lib/store/use-app-store.ts` as thin backwards-compatible facades so zero UI callers change. Gate 2-user RLS mutations behind `SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS === '1'` while keeping `test:rls:anon` safely runnable without `service_role`.

**Tech Stack:** TypeScript 5.x (strict), Node.js v26.8.1 (`tsx --test`, `node:test`, `node:assert/strict`), Zustand v5.0.15, Next.js 16.3.1 (zero new dependencies).

**Spec:** [2026-12-18-offline-sync-store-testability-design.md](../specs/2026-12-18-offline-sync-store-testability-design.md)  
**ADR:** [ADR-0003](../../adr/0003-offline-sync-store-testability.md)  
**Handover:** [2026-12-18-offline-sync-store-testability.md](../../handovers/2026-12-18-offline-sync-store-testability.md)

## Global Constraints

- Zero new entries in `package.json` `dependencies` or `devDependencies` (no `vitest`, `jsdom`, or `happy-dom`).
- Every new or refactored module must stay `<= 250 LOC` and be registered in `scripts/drift-check.ts` with `hardFail: true`.
- Preserve all existing public exports and signatures of `src/lib/offline-sync.ts` and `src/lib/store/use-app-store.ts`; zero UI caller edits.
- Strict TypeScript (`tsc --noEmit` 0 errors, no `any` types).
- Keep `npm test`, `npm run test:fast`, and `npm run test:smoke` 100% offline and deterministic.
- Do not modify `src/lib/db/schema.ts`, `src/lib/validations/`, `supabase/migrations/`, or Server Actions.
- Do not migrate client optimistic math to `toCents`/`fromCents` (`P2-1` is explicitly out of scope).
- Do not add timed `setTimeout` exponential backoff.

---

### Task 1: `offline-sync` Types, Validators & Injectable Queue Storage

**Files:**
- Create: `src/lib/offline-sync/types.ts`
- Create: `src/lib/offline-sync/queue-storage.ts`
- Test: `src/lib/__tests__/offline-sync-storage.test.ts`

**Interfaces:**
- Produces: `OfflineTransactionItem`, `OfflineTransferItem`, `DeadLetterItem`, `OfflineStorage`, `OfflineEventDispatcher`, `QueueStorageDeps`, `QueueStorage`, `SyncStoreHooks`, `SyncResult`, `SyncRunnerDeps`, `TX_QUEUE_KEY`, `TRANSFER_QUEUE_KEY`, `DEAD_LETTER_QUEUE_KEY`, `MAX_QUEUE_SIZE`, `MAX_NOTE_LEN`, `MAX_RETRY_COUNT`, `isValidUuid`, `isValidOfflineTx`, `isValidOfflineTransfer`, `getCorruptBackupKey`, `createQueueStorage`.

- [x] **Step 1: Write failing tests in `src/lib/__tests__/offline-sync-storage.test.ts`**

```ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createQueueStorage } from '@/lib/offline-sync/queue-storage';
import {
  MAX_QUEUE_SIZE,
  TX_QUEUE_KEY,
  TRANSFER_QUEUE_KEY,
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
});
```

- [x] **Step 2: Run test to verify failure**

Run: `npx tsx --test src/lib/__tests__/offline-sync-storage.test.ts`  
Expected: FAIL (`Cannot find module '@/lib/offline-sync/queue-storage'`).

- [x] **Step 3: Create `src/lib/offline-sync/types.ts` and `src/lib/offline-sync/queue-storage.ts`**

`src/lib/offline-sync/types.ts`:
```ts
export interface OfflineTransactionItem {
  id: string;
  type: 'income' | 'expense';
  amount: number;
  category_id: string;
  account_id: string;
  transaction_date: string;
  note?: string;
  is_settled?: boolean;
  created_at_local: string;
  retry_count?: number;
  last_error?: string;
  category_name?: string;
  category_icon?: string;
  category_color?: string;
  category_scope?: string;
  account_name?: string;
}

export interface OfflineTransferItem {
  id: string;
  from_account_id: string;
  to_account_id: string;
  amount: number;
  transaction_date: string;
  note?: string;
  created_at_local: string;
  retry_count?: number;
  last_error?: string;
  from_account_name?: string;
  to_account_name?: string;
}

export interface DeadLetterItem {
  id: string;
  kind: 'transaction' | 'transfer';
  item: OfflineTransactionItem | OfflineTransferItem;
  failed_at: string;
  error: string;
  retry_count: number;
}

export const TX_QUEUE_KEY = 'voney_offline_transactions_queue';
export const TRANSFER_QUEUE_KEY = 'voney_offline_transfers_queue';
export const DEAD_LETTER_QUEUE_KEY = 'voney_offline_dead_letter_queue';
export const MAX_QUEUE_SIZE = 50;
export const MAX_NOTE_LEN = 200;
export const MAX_RETRY_COUNT = 3;

export function getCorruptBackupKey(key: string): string {
  return `${key}_corrupt_backup`;
}

export function isValidUuid(v: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

export function isValidOfflineTx(item: unknown): item is OfflineTransactionItem {
  if (!item || typeof item !== 'object') return false;
  const o = item as Record<string, unknown>;
  return (
    typeof o.id === 'string' &&
    (o.type === 'income' || o.type === 'expense') &&
    typeof o.amount === 'number' &&
    Number.isFinite(o.amount) &&
    o.amount > 0 &&
    o.amount <= 1e12 &&
    typeof o.category_id === 'string' &&
    isValidUuid(o.category_id) &&
    typeof o.account_id === 'string' &&
    isValidUuid(o.account_id) &&
    typeof o.transaction_date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(o.transaction_date) &&
    (o.note === undefined || (typeof o.note === 'string' && o.note.length <= MAX_NOTE_LEN)) &&
    (o.is_settled === undefined || typeof o.is_settled === 'boolean') &&
    (o.retry_count === undefined || typeof o.retry_count === 'number') &&
    (o.last_error === undefined || typeof o.last_error === 'string')
  );
}

export function isValidOfflineTransfer(item: unknown): item is OfflineTransferItem {
  if (!item || typeof item !== 'object') return false;
  const o = item as Record<string, unknown>;
  return (
    typeof o.id === 'string' &&
    typeof o.from_account_id === 'string' &&
    isValidUuid(o.from_account_id) &&
    typeof o.to_account_id === 'string' &&
    isValidUuid(o.to_account_id) &&
    o.from_account_id !== o.to_account_id &&
    typeof o.amount === 'number' &&
    Number.isFinite(o.amount) &&
    o.amount > 0 &&
    o.amount <= 1e12 &&
    typeof o.transaction_date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(o.transaction_date) &&
    (o.note === undefined || (typeof o.note === 'string' && o.note.length <= MAX_NOTE_LEN)) &&
    (o.retry_count === undefined || typeof o.retry_count === 'number') &&
    (o.last_error === undefined || typeof o.last_error === 'string')
  );
}

export interface OfflineStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type OfflineEventDispatcher = (name: string, detail?: Record<string, unknown>) => void;

export interface QueueStorageDeps {
  getStorage: () => OfflineStorage | null;
  dispatchEvent: OfflineEventDispatcher;
  nowIso: () => string;
  generateId: () => string;
}

export interface QueueStorage {
  getOfflineTxQueue(): OfflineTransactionItem[];
  getOfflineTransferQueue(): OfflineTransferItem[];
  getOfflineQueueCount(): number;
  invalidateCache(): void;
  saveOfflineTransaction(
    item: Omit<OfflineTransactionItem, 'id' | 'created_at_local'> & { id?: string },
  ): OfflineTransactionItem;
  saveOfflineTransfer(
    item: Omit<OfflineTransferItem, 'id' | 'created_at_local'> & { id?: string },
  ): OfflineTransferItem;
  removeOfflineTx(id: string): void;
  removeOfflineTransfer(id: string): void;
  updateOfflineTxRetry(id: string, retryCount: number, errorMsg: string): void;
  updateOfflineTransferRetry(id: string, retryCount: number, errorMsg: string): void;
  getDeadLetterQueue(): DeadLetterItem[];
  getDeadLetterCount(): number;
  saveToDeadLetterQueue(deadItem: DeadLetterItem): void;
  dismissDeadLetterItem(id: string): void;
  clearDeadLetterQueue(): void;
}

export interface SyncStoreHooks {
  markTransactionSynced(tempId: string, realId?: string): void;
  revertTransaction(tempId: string, monthKey: string): void;
  revertTransfer(tempId: string, monthKey: string): void;
}

export interface SyncResult {
  syncedCount: number;
  errors: string[];
}

export interface SyncRunnerDeps {
  storage: QueueStorage;
  isOnline: () => boolean;
  dispatchEvent: OfflineEventDispatcher;
  nowIso: () => string;
  createTransaction: (input: {
    id?: string;
    type: 'income' | 'expense';
    amount: number;
    category_id: string;
    account_id: string;
    transaction_date: string;
    note?: string;
    is_settled?: boolean;
  }) => Promise<{ id?: string } | undefined>;
  createTransfer: (input: {
    id: string;
    from_account_id: string;
    to_account_id: string;
    amount: number;
    transaction_date: string;
    note?: string;
  }) => Promise<unknown>;
  store: SyncStoreHooks;
  onBackgroundError?: (err: unknown) => void;
}
```

`src/lib/offline-sync/queue-storage.ts`:
```ts
import {
  DEAD_LETTER_QUEUE_KEY,
  MAX_NOTE_LEN,
  MAX_QUEUE_SIZE,
  TRANSFER_QUEUE_KEY,
  TX_QUEUE_KEY,
  getCorruptBackupKey,
  isValidOfflineTransfer,
  isValidOfflineTx,
  isValidUuid,
  type DeadLetterItem,
  type OfflineStorage,
  type OfflineTransactionItem,
  type OfflineTransferItem,
  type QueueStorage,
  type QueueStorageDeps,
} from './types';

function backupCorruptPayload(
  storage: OfflineStorage,
  key: string,
  raw: string,
  dispatchEvent: QueueStorageDeps['dispatchEvent'],
) {
  const backupKey = getCorruptBackupKey(key);
  try {
    if (storage.getItem(backupKey) === null) {
      storage.setItem(backupKey, raw);
    }
    dispatchEvent('voney:offline-queue-corrupted', { key, backupKey });
  } catch (err) {
    console.error('Failed to preserve corrupt offline queue:', err);
  }
}

export function createQueueStorage(deps: QueueStorageDeps): QueueStorage {
  let cachedCount: number | null = null;
  const invalidateCache = () => {
    cachedCount = null;
  };

  function readQueue<T>(key: string, validator: (v: unknown) => v is T): T[] {
    const storage = deps.getStorage();
    if (!storage) return [];
    let raw: string | null = null;
    try {
      raw = storage.getItem(key);
    } catch {
      return [];
    }
    if (!raw) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        backupCorruptPayload(storage, key, raw, deps.dispatchEvent);
        return [];
      }
      const valid = parsed.filter(validator);
      if (valid.length < parsed.length) {
        backupCorruptPayload(storage, key, raw, deps.dispatchEvent);
      }
      return valid.slice(0, MAX_QUEUE_SIZE);
    } catch {
      backupCorruptPayload(storage, key, raw, deps.dispatchEvent);
      return [];
    }
  }

  const getOfflineTxQueue = () => readQueue(TX_QUEUE_KEY, isValidOfflineTx);
  const getOfflineTransferQueue = () => readQueue(TRANSFER_QUEUE_KEY, isValidOfflineTransfer);

  function getOfflineQueueCount(): number {
    if (cachedCount !== null) return cachedCount;
    const storage = deps.getStorage();
    if (!storage) return 0;
    try {
      if (!storage.getItem(TX_QUEUE_KEY) && !storage.getItem(TRANSFER_QUEUE_KEY)) {
        cachedCount = 0;
        return 0;
      }
      const count = getOfflineTxQueue().length + getOfflineTransferQueue().length;
      cachedCount = count;
      return count;
    } catch {
      return 0;
    }
  }

  function saveOfflineTransaction(
    item: Omit<OfflineTransactionItem, 'id' | 'created_at_local'> & { id?: string },
  ): OfflineTransactionItem {
    if (!isValidUuid(item.category_id) || !isValidUuid(item.account_id)) {
      throw new Error('Invalid ID format');
    }
    if (!Number.isFinite(item.amount) || item.amount <= 0 || item.amount > 1e12) {
      throw new Error('Invalid amount');
    }
    if (item.note && item.note.length > MAX_NOTE_LEN) throw new Error('Note too long');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(item.transaction_date)) throw new Error('Invalid date');

    const storage = deps.getStorage();
    if (!storage) throw new Error('Offline storage unavailable');

    const newItem: OfflineTransactionItem = {
      ...item,
      is_settled: item.is_settled !== undefined ? item.is_settled : true,
      note: item.note?.slice(0, MAX_NOTE_LEN),
      id: item.id && isValidUuid(item.id) ? item.id : deps.generateId(),
      created_at_local: deps.nowIso(),
    };
    const queue = getOfflineTxQueue();
    if (queue.length >= MAX_QUEUE_SIZE) {
      throw new Error('Offline queue full (50 max) - sync or clear first');
    }
    queue.push(newItem);
    storage.setItem(TX_QUEUE_KEY, JSON.stringify(queue));
    invalidateCache();
    deps.dispatchEvent('voney:offline-queue-updated');
    return newItem;
  }

  function saveOfflineTransfer(
    item: Omit<OfflineTransferItem, 'id' | 'created_at_local'> & { id?: string },
  ): OfflineTransferItem {
    if (!isValidUuid(item.from_account_id) || !isValidUuid(item.to_account_id)) {
      throw new Error('Invalid ID format');
    }
    if (item.from_account_id === item.to_account_id) throw new Error('Source/dest must differ');
    if (!Number.isFinite(item.amount) || item.amount <= 0 || item.amount > 1e12) {
      throw new Error('Invalid amount');
    }
    if (item.note && item.note.length > MAX_NOTE_LEN) throw new Error('Note too long');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(item.transaction_date)) throw new Error('Invalid date');

    const storage = deps.getStorage();
    if (!storage) throw new Error('Offline storage unavailable');

    const newItem: OfflineTransferItem = {
      ...item,
      note: item.note?.slice(0, MAX_NOTE_LEN),
      id: item.id || `offline_tr_${deps.generateId()}`,
      created_at_local: deps.nowIso(),
    };
    const queue = getOfflineTransferQueue();
    if (queue.length >= MAX_QUEUE_SIZE) throw new Error('Offline queue full (50 max)');
    queue.push(newItem);
    storage.setItem(TRANSFER_QUEUE_KEY, JSON.stringify(queue));
    invalidateCache();
    deps.dispatchEvent('voney:offline-queue-updated');
    return newItem;
  }

  function writeQueueUpdate(key: string, next: unknown[], label: string, notify: boolean) {
    const storage = deps.getStorage();
    if (!storage) return;
    try {
      storage.setItem(key, JSON.stringify(next));
      if (notify) {
        invalidateCache();
        deps.dispatchEvent('voney:offline-queue-updated');
      }
    } catch (err) {
      console.error(`Failed to update ${label}:`, err);
    }
  }

  const removeOfflineTx = (id: string) =>
    writeQueueUpdate(
      TX_QUEUE_KEY,
      getOfflineTxQueue().filter((item) => item.id !== id),
      'tx offline queue',
      true,
    );

  const removeOfflineTransfer = (id: string) => {
    const rootId = id.replace(/_(out|in)$/, '');
    writeQueueUpdate(
      TRANSFER_QUEUE_KEY,
      getOfflineTransferQueue().filter((item) => item.id !== rootId && item.id !== id),
      'transfer offline queue',
      true,
    );
  };

  const updateOfflineTxRetry = (id: string, retryCount: number, errorMsg: string) =>
    writeQueueUpdate(
      TX_QUEUE_KEY,
      getOfflineTxQueue().map((i) =>
        i.id === id ? { ...i, retry_count: retryCount, last_error: errorMsg } : i,
      ),
      'tx retry count',
      false,
    );

  const updateOfflineTransferRetry = (id: string, retryCount: number, errorMsg: string) =>
    writeQueueUpdate(
      TRANSFER_QUEUE_KEY,
      getOfflineTransferQueue().map((i) =>
        i.id === id ? { ...i, retry_count: retryCount, last_error: errorMsg } : i,
      ),
      'transfer retry count',
      false,
    );

  function getDeadLetterQueue(): DeadLetterItem[] {
    const storage = deps.getStorage();
    if (!storage) return [];
    try {
      const raw = storage.getItem(DEAD_LETTER_QUEUE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? (parsed as DeadLetterItem[]).slice(0, 50) : [];
    } catch {
      return [];
    }
  }

  const getDeadLetterCount = () => getDeadLetterQueue().length;

  function writeDeadLetter(next: DeadLetterItem[]) {
    const storage = deps.getStorage();
    if (!storage) return;
    try {
      storage.setItem(DEAD_LETTER_QUEUE_KEY, JSON.stringify(next));
      deps.dispatchEvent('voney:dead-letter-updated', { count: next.length });
    } catch (err) {
      console.error('Failed to update dead-letter queue:', err);
    }
  }

  const saveToDeadLetterQueue = (deadItem: DeadLetterItem) =>
    writeDeadLetter([deadItem, ...getDeadLetterQueue().filter((d) => d.id !== deadItem.id)].slice(0, 50));

  const dismissDeadLetterItem = (id: string) =>
    writeDeadLetter(getDeadLetterQueue().filter((d) => d.id !== id));

  function clearDeadLetterQueue() {
    const storage = deps.getStorage();
    if (!storage) return;
    try {
      storage.removeItem(DEAD_LETTER_QUEUE_KEY);
      deps.dispatchEvent('voney:dead-letter-updated', { count: 0 });
    } catch (err) {
      console.error('Failed to clear dead-letter queue:', err);
    }
  }

  return {
    getOfflineTxQueue,
    getOfflineTransferQueue,
    getOfflineQueueCount,
    invalidateCache,
    saveOfflineTransaction,
    saveOfflineTransfer,
    removeOfflineTx,
    removeOfflineTransfer,
    updateOfflineTxRetry,
    updateOfflineTransferRetry,
    getDeadLetterQueue,
    getDeadLetterCount,
    saveToDeadLetterQueue,
    dismissDeadLetterItem,
    clearDeadLetterQueue,
  };
}
```

- [x] **Step 4: Run test to verify pass**

Run: `npx tsx --test src/lib/__tests__/offline-sync-storage.test.ts`  
Expected: PASS (`5` tests, `0` failures).

---

### Task 2: `offline-sync` Sync Runner & Backwards-Compatible Facade

**Files:**
- Create: `src/lib/offline-sync/sync-runner.ts`
- Modify: `src/lib/offline-sync.ts` (replace internals with thin facade; keep all public exports)
- Test: `src/lib/__tests__/offline-sync-runner.test.ts`

**Interfaces:**
- Consumes: `QueueStorage`, `SyncRunnerDeps`, `SyncResult`, `MAX_RETRY_COUNT`, `isValidUuid` from `./types` and `getMonthKeyFromDateString` from `@/lib/utils`.
- Produces: `isPermanentError`, `createSyncRunner` from `src/lib/offline-sync/sync-runner.ts`; identical public API from `src/lib/offline-sync.ts`.

- [x] **Step 1: Write failing tests in `src/lib/__tests__/offline-sync-runner.test.ts`**

```ts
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
    let storageRef!: ReturnType<typeof createQueueStorage>;
    const { storage, runner } = setupRunner({
      createTransaction: async (input) => {
        attempts.push(input.note ?? '');
        if (input.note === 'flaky') {
          storageRef.saveOfflineTransaction({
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
    storageRef = storage;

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
    let setOfflineFn!: (v: boolean) => void;
    const { storage, runner, setOnline } = setupRunner({
      createTransaction: async () => {
        calls++;
        setOfflineFn(false);
        throw new Error('Failed to fetch');
      },
    });
    setOfflineFn = setOnline;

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
```

- [x] **Step 2: Run test to verify failure**

Run: `npx tsx --test src/lib/__tests__/offline-sync-runner.test.ts`  
Expected: FAIL (`Cannot find module '@/lib/offline-sync/sync-runner'`).

- [x] **Step 3: Create `src/lib/offline-sync/sync-runner.ts` and slim `src/lib/offline-sync.ts`**

`src/lib/offline-sync/sync-runner.ts`:
```ts
import { getMonthKeyFromDateString } from '@/lib/utils';
import { MAX_RETRY_COUNT, isValidUuid, type SyncResult, type SyncRunnerDeps } from './types';

/** Check if an error is permanent (un-syncable) vs transient network drop */
export function isPermanentError(message: string): boolean {
  if (!message || typeof message !== 'string') return false;
  const lower = message.toLowerCase();
  return (
    lower.includes('account not found') ||
    lower.includes('category not found') ||
    lower.includes('not authenticated') ||
    lower.includes('unauthorized') ||
    lower.includes('invalid input') ||
    lower.includes('foreign key') ||
    lower.includes('violates foreign key') ||
    lower.includes('23503') ||
    lower.includes('invalid id format') ||
    lower.includes('source and destination accounts must be different') ||
    lower.includes('amount must be greater than 0')
  );
}

export function createSyncRunner(deps: SyncRunnerDeps) {
  let activeSyncPromise: Promise<SyncResult> | null = null;

  async function runSinglePass(): Promise<SyncResult> {
    let syncedCount = 0;
    const errors: string[] = [];
    const attemptedTxIds = new Set<string>();
    const attemptedTrIds = new Set<string>();
    let processedAny = false;

    while (deps.isOnline()) {
      const txQueue = deps.storage.getOfflineTxQueue().filter((t) => !attemptedTxIds.has(t.id));
      const trQueue = deps.storage
        .getOfflineTransferQueue()
        .filter((t) => !attemptedTrIds.has(t.id));

      if (txQueue.length === 0 && trQueue.length === 0) {
        break;
      }
      processedAny = true;

      for (const tx of txQueue) {
        attemptedTxIds.add(tx.id);
        try {
          const res = await deps.createTransaction({
            id: isValidUuid(tx.id) ? tx.id : undefined,
            type: tx.type,
            amount: tx.amount,
            category_id: tx.category_id,
            account_id: tx.account_id,
            transaction_date: tx.transaction_date,
            note: tx.note || undefined,
            is_settled: tx.is_settled,
          });
          deps.store.markTransactionSynced(tx.id, res?.id);
          deps.storage.removeOfflineTx(tx.id);
          syncedCount++;
        } catch (err) {
          if (!deps.isOnline()) {
            errors.push('Network connection lost during sync');
            break;
          }
          const errorMsg = err instanceof Error ? err.message : 'Failed to sync transaction';
          const nextRetryCount = (tx.retry_count ?? 0) + 1;
          if (isPermanentError(errorMsg) || nextRetryCount >= MAX_RETRY_COUNT) {
            deps.storage.removeOfflineTx(tx.id);
            deps.storage.saveToDeadLetterQueue({
              id: tx.id,
              kind: 'transaction',
              item: { ...tx, retry_count: nextRetryCount, last_error: errorMsg },
              failed_at: deps.nowIso(),
              error: errorMsg,
              retry_count: nextRetryCount,
            });
            try {
              deps.store.revertTransaction(tx.id, getMonthKeyFromDateString(tx.transaction_date));
            } catch {
              // Ignore store revert failure
            }
            errors.push(`Quarantined un-syncable transaction (${errorMsg})`);
          } else {
            deps.storage.updateOfflineTxRetry(tx.id, nextRetryCount, errorMsg);
            errors.push(errorMsg);
          }
        }
      }

      if (!deps.isOnline()) break;

      for (const tr of trQueue) {
        attemptedTrIds.add(tr.id);
        try {
          await deps.createTransfer({
            id: tr.id,
            from_account_id: tr.from_account_id,
            to_account_id: tr.to_account_id,
            amount: tr.amount,
            transaction_date: tr.transaction_date,
            note: tr.note || undefined,
          });
          deps.store.markTransactionSynced(tr.id);
          deps.storage.removeOfflineTransfer(tr.id);
          syncedCount++;
        } catch (err) {
          if (!deps.isOnline()) {
            errors.push('Network connection lost during sync');
            break;
          }
          const errorMsg = err instanceof Error ? err.message : 'Failed to sync transfer';
          const nextRetryCount = (tr.retry_count ?? 0) + 1;
          if (isPermanentError(errorMsg) || nextRetryCount >= MAX_RETRY_COUNT) {
            deps.storage.removeOfflineTransfer(tr.id);
            deps.storage.saveToDeadLetterQueue({
              id: tr.id,
              kind: 'transfer',
              item: { ...tr, retry_count: nextRetryCount, last_error: errorMsg },
              failed_at: deps.nowIso(),
              error: errorMsg,
              retry_count: nextRetryCount,
            });
            try {
              deps.store.revertTransfer(tr.id, getMonthKeyFromDateString(tr.transaction_date));
            } catch {
              // Ignore store revert failure
            }
            errors.push(`Quarantined un-syncable transfer (${errorMsg})`);
          } else {
            deps.storage.updateOfflineTransferRetry(tr.id, nextRetryCount, errorMsg);
            errors.push(errorMsg);
          }
        }
      }
    }

    if (processedAny) {
      deps.dispatchEvent('voney:offline-synced', {
        syncedCount,
        hasErrors: errors.length > 0,
        errors,
      });
    }
    return { syncedCount, errors };
  }

  async function syncOfflineQueue(): Promise<SyncResult> {
    if (!deps.isOnline()) return { syncedCount: 0, errors: ['Device is offline'] };
    if (activeSyncPromise) return activeSyncPromise;

    activeSyncPromise = runSinglePass().finally(() => {
      activeSyncPromise = null;
    });
    return activeSyncPromise;
  }

  function triggerBackgroundSync() {
    if (!deps.isOnline() || activeSyncPromise) return;
    syncOfflineQueue().catch((err) => {
      if (deps.onBackgroundError) {
        deps.onBackgroundError(err);
      } else {
        console.warn('Background sync encountered an error:', err);
      }
    });
  }

  return {
    syncOfflineQueue,
    triggerBackgroundSync,
    isSyncing: () => activeSyncPromise !== null,
  };
}
```

`src/lib/offline-sync.ts` (facade replacing the 508-line file):
```ts
import { createTransaction, createTransfer } from '@/app/actions/transactions';
import { useAppStore } from '@/lib/store/use-app-store';
import { generateUuid } from '@/lib/utils';
import { createQueueStorage } from './offline-sync/queue-storage';
import { createSyncRunner, isPermanentError } from './offline-sync/sync-runner';
import {
  MAX_RETRY_COUNT,
  TRANSFER_QUEUE_KEY,
  TX_QUEUE_KEY,
  type DeadLetterItem,
  type OfflineTransactionItem,
  type OfflineTransferItem,
} from './offline-sync/types';

export { MAX_RETRY_COUNT, isPermanentError };
export type { DeadLetterItem, OfflineTransactionItem, OfflineTransferItem };

let listenersAttached = false;

function dispatchBrowserEvent(name: string, detail?: Record<string, unknown>) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(name, detail ? { detail } : undefined));
}

const browserStorage = createQueueStorage({
  getStorage: () => (typeof window === 'undefined' ? null : window.localStorage),
  dispatchEvent: dispatchBrowserEvent,
  nowIso: () => new Date().toISOString(),
  generateId: generateUuid,
});

function attachOfflineListeners() {
  if (listenersAttached || typeof window === 'undefined') return;
  listenersAttached = true;
  const invalidate = () => browserStorage.invalidateCache();
  window.addEventListener('voney:offline-queue-updated', invalidate);
  window.addEventListener('voney:offline-synced', invalidate);
  window.addEventListener('storage', (e) => {
    if (e.key === TX_QUEUE_KEY || e.key === TRANSFER_QUEUE_KEY) invalidate();
  });
}

const browserSyncRunner = createSyncRunner({
  storage: browserStorage,
  isOnline: () => typeof window !== 'undefined' && navigator.onLine,
  dispatchEvent: dispatchBrowserEvent,
  nowIso: () => new Date().toISOString(),
  createTransaction,
  createTransfer,
  store: {
    markTransactionSynced: (tempId, realId) =>
      useAppStore.getState().markTransactionSynced(tempId, realId),
    revertTransaction: (tempId, monthKey) =>
      useAppStore.getState().optimisticDeleteTransaction(tempId, monthKey),
    revertTransfer: (tempId, monthKey) =>
      useAppStore.getState().optimisticDeleteTransfer(tempId, monthKey),
  },
});

export const getOfflineTxQueue = () => browserStorage.getOfflineTxQueue();
export const getOfflineTransferQueue = () => browserStorage.getOfflineTransferQueue();

export function getOfflineQueueCount(): number {
  if (typeof window === 'undefined') return 0;
  attachOfflineListeners();
  return browserStorage.getOfflineQueueCount();
}

export const saveOfflineTransaction = (
  item: Omit<OfflineTransactionItem, 'id' | 'created_at_local'> & { id?: string },
) => browserStorage.saveOfflineTransaction(item);

export const saveOfflineTransfer = (
  item: Omit<OfflineTransferItem, 'id' | 'created_at_local'> & { id?: string },
) => browserStorage.saveOfflineTransfer(item);

export const removeOfflineTx = (id: string) => browserStorage.removeOfflineTx(id);
export const removeOfflineTransfer = (id: string) => browserStorage.removeOfflineTransfer(id);
export const getDeadLetterQueue = () => browserStorage.getDeadLetterQueue();
export const getDeadLetterCount = () => browserStorage.getDeadLetterCount();
export const saveToDeadLetterQueue = (deadItem: DeadLetterItem) =>
  browserStorage.saveToDeadLetterQueue(deadItem);
export const dismissDeadLetterItem = (id: string) => browserStorage.dismissDeadLetterItem(id);
export const clearDeadLetterQueue = () => browserStorage.clearDeadLetterQueue();

export function rehydrateOfflineQueueIntoStore(): void {
  if (typeof window === 'undefined') return;
  try {
    const txQueue = getOfflineTxQueue();
    const trQueue = getOfflineTransferQueue();
    if (txQueue.length > 0 || trQueue.length > 0) {
      useAppStore.getState().rehydrateOfflineQueue(txQueue, trQueue);
    }
  } catch (err) {
    console.error('Failed to rehydrate offline queue into store:', err);
  }
}

export async function syncOfflineQueue(): Promise<{ syncedCount: number; errors: string[] }> {
  if (typeof window === 'undefined') return { syncedCount: 0, errors: [] };
  return browserSyncRunner.syncOfflineQueue();
}

export function triggerBackgroundSync(): void {
  if (typeof window === 'undefined') return;
  browserSyncRunner.triggerBackgroundSync();
}
```

- [x] **Step 4: Run test to verify pass**

Run: `npx tsx --test src/lib/__tests__/offline-sync-storage.test.ts src/lib/__tests__/offline-sync-runner.test.ts`  
Expected: PASS (`10` tests, `0` failures).

---

### Task 3: Zustand Optimistic Store Pure Reducers & Thin Wrapper

**Files:**
- Create: `src/lib/store/store-types.ts`
- Create: `src/lib/store/optimistic-reducers.ts`
- Create: `src/lib/store/rehydrate-reducer.ts`
- Modify: `src/lib/store/use-app-store.ts` (slim to thin wrapper; keep all public exports & signatures)
- Test: `src/lib/__tests__/app-store.test.ts`

**Interfaces:**
- Consumes: `FinancialHealthResult` from `@/lib/financial-health`, `getJakartaDateParts` and `getMonthKeyFromDateString` from `@/lib/utils`.
- Produces: `CachedTransaction` (with optional `affectsCache?: boolean`), `CachedMonthSummary`, `CachedCounts`, `RehydratedOfflineTx`, `RehydratedOfflineTransfer`, `AppStoreState`, `AppStoreData`, `applyAddTransaction`, `applyAddTransfer`, `applyMarkTransactionSynced`, `applySettleTransaction`, `applyDeleteTransaction`, `applyDeleteTransfer`, `applyRehydrateOfflineQueue`, and unchanged `useAppStore`.

- [x] **Step 1: Write failing tests in `src/lib/__tests__/app-store.test.ts`**

```ts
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
});
```

- [x] **Step 2: Run test to verify failure**

Run: `npx tsx --test src/lib/__tests__/app-store.test.ts`  
Expected: FAIL (`Cannot find module '@/lib/store/optimistic-reducers'`).

- [x] **Step 3: Create `src/lib/store/store-types.ts`, `src/lib/store/optimistic-reducers.ts`, `src/lib/store/rehydrate-reducer.ts`, and slim `src/lib/store/use-app-store.ts`**

`src/lib/store/store-types.ts`:
```ts
import type { FinancialHealthResult } from '@/lib/financial-health';

export interface CachedTransaction {
  id: string;
  type: 'income' | 'expense';
  amount: number;
  note: string | null;
  transaction_date: string;
  created_at: string;
  isPending?: boolean;
  is_settled?: boolean;
  affectsCache?: boolean;
  categories: { id?: string; name: string; icon: string; color: string; scope?: string } | null;
  accounts: { id?: string; name: string } | null;
}

export interface CachedMonthSummary {
  income: number;
  expense: number;
  net: number;
}

export interface CachedCounts {
  all: number;
  income: number;
  expense: number;
}

export interface RehydratedOfflineTx {
  id: string;
  type: 'income' | 'expense';
  amount: number;
  category_id: string;
  account_id: string;
  transaction_date: string;
  note?: string;
  is_settled?: boolean;
  created_at_local?: string;
  category_name?: string;
  category_icon?: string;
  category_color?: string;
  category_scope?: string;
  account_name?: string;
}

export interface RehydratedOfflineTransfer {
  id: string;
  from_account_id: string;
  to_account_id: string;
  amount: number;
  transaction_date: string;
  note?: string;
  created_at_local?: string;
  from_account_name?: string;
  to_account_name?: string;
}

export interface AppStoreData {
  txCache: Record<string, CachedTransaction[]>;
  summaryCache: Record<string, CachedMonthSummary>;
  healthCache: Record<string, FinancialHealthResult>;
  countsCache: Record<string, CachedCounts>;
  dashboardTotalBalance: number | null;
  dashboardIncome: number | null;
  dashboardExpense: number | null;
}

export interface AppStoreState extends AppStoreData {
  setTransactionsForMonth: (key: string, txs: CachedTransaction[]) => void;
  setSummaryForMonth: (key: string, summary: CachedMonthSummary) => void;
  setHealthForMonth: (key: string, health: FinancialHealthResult) => void;
  setCountsForMonth: (key: string, counts: CachedCounts) => void;
  setDashboardCache: (balance: number, income: number, expense: number) => void;
  optimisticAddTransaction: (
    tx: Omit<CachedTransaction, 'id' | 'created_at'> & {
      id?: string;
      created_at?: string;
      isPending?: boolean;
    },
  ) => void;
  optimisticAddTransfer: (params: {
    id: string;
    fromAccount: { id: string; name: string };
    toAccount: { id: string; name: string };
    amount: number;
    transaction_date: string;
    note?: string | null;
  }) => void;
  markTransactionSynced: (tempId: string, realId?: string) => void;
  optimisticSettleTransaction: (id: string, amount: number, type: 'income' | 'expense') => void;
  optimisticDeleteTransaction: (id: string, monthKey: string) => void;
  optimisticDeleteTransfer: (transferId: string, monthKey: string) => void;
  rehydrateOfflineQueue: (
    txQueue: RehydratedOfflineTx[],
    trQueue?: RehydratedOfflineTransfer[],
  ) => void;
}
```

`src/lib/store/optimistic-reducers.ts`:
```ts
import { getJakartaDateParts, getMonthKeyFromDateString } from '@/lib/utils';
import type { AppStoreData, CachedTransaction } from './store-types';

export const TRANSFER_CATEGORY = {
  name: 'Transfer',
  icon: 'ArrowRightLeft',
  color: '#14B8A6',
};

function currentJakartaMonthKey(): string {
  const { month, year } = getJakartaDateParts();
  return `${month}-${year}`;
}

export function applyAddTransaction(
  state: AppStoreData,
  tx: Omit<CachedTransaction, 'id' | 'created_at'> & {
    id?: string;
    created_at?: string;
    isPending?: boolean;
  },
  options: { monthKeyNow?: string; nowIso?: string; generateId?: () => string } = {},
): Partial<AppStoreData> {
  const key = getMonthKeyFromDateString(tx.transaction_date);
  const currentList = state.txCache[key] || [];
  const isSettled = tx.is_settled ?? true;
  const fallbackId = options.generateId
    ? options.generateId()
    : `temp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  const fullTx: CachedTransaction = {
    ...tx,
    id: tx.id || fallbackId,
    created_at: tx.created_at || options.nowIso || new Date().toISOString(),
    isPending: tx.isPending !== undefined ? tx.isPending : true,
    is_settled: isSettled,
    affectsCache: true,
  };

  const updatedList = [fullTx, ...currentList.filter((t) => t.id !== fullTx.id)];
  const currentSummary = state.summaryCache[key] || { income: 0, expense: 0, net: 0 };
  const newIncome = tx.type === 'income' ? currentSummary.income + tx.amount : currentSummary.income;
  const newExpense =
    tx.type === 'expense' ? currentSummary.expense + tx.amount : currentSummary.expense;

  const newBalance =
    state.dashboardTotalBalance !== null && isSettled
      ? tx.type === 'income'
        ? state.dashboardTotalBalance + tx.amount
        : state.dashboardTotalBalance - tx.amount
      : state.dashboardTotalBalance;

  const isCurrentMonth = key === (options.monthKeyNow ?? currentJakartaMonthKey());

  return {
    txCache: { ...state.txCache, [key]: updatedList },
    summaryCache: {
      ...state.summaryCache,
      [key]: { income: newIncome, expense: newExpense, net: newIncome - newExpense },
    },
    dashboardTotalBalance: newBalance,
    dashboardIncome:
      isCurrentMonth && state.dashboardIncome !== null
        ? state.dashboardIncome + (tx.type === 'income' ? tx.amount : 0)
        : state.dashboardIncome,
    dashboardExpense:
      isCurrentMonth && state.dashboardExpense !== null
        ? state.dashboardExpense + (tx.type === 'expense' ? tx.amount : 0)
        : state.dashboardExpense,
  };
}

export function applyAddTransfer(
  state: AppStoreData,
  params: {
    id: string;
    fromAccount: { id: string; name: string };
    toAccount: { id: string; name: string };
    amount: number;
    transaction_date: string;
    note?: string | null;
  },
  options: { nowIso?: string } = {},
): Partial<AppStoreData> {
  const key = getMonthKeyFromDateString(params.transaction_date);
  const currentList = state.txCache[key] || [];
  const nowIso = options.nowIso ?? new Date().toISOString();

  const outTx: CachedTransaction = {
    id: `${params.id}_out`,
    type: 'expense',
    amount: params.amount,
    note: params.note
      ? `Transfer to ${params.toAccount.name}: ${params.note}`
      : `Transfer to ${params.toAccount.name}`,
    transaction_date: params.transaction_date,
    created_at: nowIso,
    isPending: true,
    is_settled: true,
    categories: TRANSFER_CATEGORY,
    accounts: { id: params.fromAccount.id, name: params.fromAccount.name },
  };
  const inTx: CachedTransaction = {
    id: `${params.id}_in`,
    type: 'income',
    amount: params.amount,
    note: params.note
      ? `Transfer from ${params.fromAccount.name}: ${params.note}`
      : `Transfer from ${params.fromAccount.name}`,
    transaction_date: params.transaction_date,
    created_at: nowIso,
    isPending: true,
    is_settled: true,
    categories: TRANSFER_CATEGORY,
    accounts: { id: params.toAccount.id, name: params.toAccount.name },
  };

  const updatedList = [
    outTx,
    inTx,
    ...currentList.filter((t) => t.id !== outTx.id && t.id !== inTx.id && t.id !== params.id),
  ];
  return { txCache: { ...state.txCache, [key]: updatedList } };
}

export function applyMarkTransactionSynced(
  state: AppStoreData,
  tempId: string,
  realId?: string,
): Partial<AppStoreData> {
  const newTxCache: Record<string, CachedTransaction[]> = {};
  let changed = false;

  for (const [key, list] of Object.entries(state.txCache)) {
    newTxCache[key] = list.map((t) => {
      if (t.id === tempId || t.id === `${tempId}_out` || t.id === `${tempId}_in`) {
        changed = true;
        return {
          ...t,
          id: realId && t.id === tempId ? realId : t.id,
          isPending: false,
        };
      }
      return t;
    });
  }
  return changed ? { txCache: newTxCache } : {};
}

export function applySettleTransaction(
  state: AppStoreData,
  id: string,
  amount: number,
  type: 'income' | 'expense',
): Partial<AppStoreData> {
  const newTxCache: Record<string, CachedTransaction[]> = {};
  let changed = false;
  let wasUnsettled = false;

  for (const [key, list] of Object.entries(state.txCache)) {
    newTxCache[key] = list.map((t) => {
      if (t.id === id) {
        changed = true;
        if ((t.is_settled ?? true) === false) {
          wasUnsettled = true;
        }
        return { ...t, is_settled: true };
      }
      return t;
    });
  }

  const newBalance =
    changed && wasUnsettled && state.dashboardTotalBalance !== null
      ? type === 'income'
        ? state.dashboardTotalBalance + amount
        : state.dashboardTotalBalance - amount
      : state.dashboardTotalBalance;

  return {
    txCache: changed ? newTxCache : state.txCache,
    dashboardTotalBalance: newBalance,
  };
}

export function applyDeleteTransaction(
  state: AppStoreData,
  id: string,
  monthKey: string,
  options: { monthKeyNow?: string } = {},
): Partial<AppStoreData> {
  const currentList = state.txCache[monthKey] || [];
  const tx = currentList.find((t) => t.id === id);
  const updatedList = currentList.filter((t) => t.id !== id);

  if (!tx || tx.affectsCache === false) {
    return { txCache: { ...state.txCache, [monthKey]: updatedList } };
  }

  const currentSummary = state.summaryCache[monthKey] || { income: 0, expense: 0, net: 0 };
  const newIncome =
    tx.type === 'income' ? Math.max(0, currentSummary.income - tx.amount) : currentSummary.income;
  const newExpense =
    tx.type === 'expense'
      ? Math.max(0, currentSummary.expense - tx.amount)
      : currentSummary.expense;
  const isSettled = tx.is_settled ?? true;
  const newBalance =
    state.dashboardTotalBalance !== null
      ? isSettled
        ? tx.type === 'income'
          ? state.dashboardTotalBalance - tx.amount
          : state.dashboardTotalBalance + tx.amount
        : state.dashboardTotalBalance
      : null;

  const isCurrentMonth = monthKey === (options.monthKeyNow ?? currentJakartaMonthKey());
  return {
    txCache: { ...state.txCache, [monthKey]: updatedList },
    summaryCache: {
      ...state.summaryCache,
      [monthKey]: { income: newIncome, expense: newExpense, net: newIncome - newExpense },
    },
    dashboardTotalBalance: newBalance,
    dashboardIncome:
      isCurrentMonth && state.dashboardIncome !== null
        ? tx.type === 'income'
          ? Math.max(0, state.dashboardIncome - tx.amount)
          : state.dashboardIncome
        : state.dashboardIncome,
    dashboardExpense:
      isCurrentMonth && state.dashboardExpense !== null
        ? tx.type === 'expense'
          ? Math.max(0, state.dashboardExpense - tx.amount)
          : state.dashboardExpense
        : state.dashboardExpense,
  };
}

export function applyDeleteTransfer(
  state: AppStoreData,
  transferId: string,
  monthKey: string,
): Partial<AppStoreData> {
  const currentList = state.txCache[monthKey] || [];
  const updatedList = currentList.filter(
    (t) => t.id !== transferId && t.id !== `${transferId}_out` && t.id !== `${transferId}_in`,
  );
  return { txCache: { ...state.txCache, [monthKey]: updatedList } };
}
```

`src/lib/store/rehydrate-reducer.ts`:
```ts
import { getMonthKeyFromDateString } from '@/lib/utils';
import { TRANSFER_CATEGORY } from './optimistic-reducers';
import type {
  AppStoreData,
  CachedTransaction,
  RehydratedOfflineTransfer,
  RehydratedOfflineTx,
} from './store-types';

export function applyRehydrateOfflineQueue(
  state: AppStoreData,
  txQueue: RehydratedOfflineTx[],
  trQueue: RehydratedOfflineTransfer[] = [],
  options: { nowIso?: string } = {},
): Partial<AppStoreData> {
  if (txQueue.length === 0 && trQueue.length === 0) return {};
  const newTxCache = { ...state.txCache };
  let hasChanges = false;
  const fallbackNow = options.nowIso ?? new Date().toISOString();

  for (const item of txQueue) {
    const monthKey = getMonthKeyFromDateString(item.transaction_date);
    const currentList = newTxCache[monthKey] || [];
    if (currentList.some((t) => t.id === item.id)) continue;
    hasChanges = true;
    const rehydratedTx: CachedTransaction = {
      id: item.id,
      type: item.type,
      amount: item.amount,
      note: item.note || null,
      transaction_date: item.transaction_date,
      created_at: item.created_at_local || fallbackNow,
      isPending: true,
      is_settled: item.is_settled ?? true,
      affectsCache: false,
      categories: {
        id: item.category_id,
        name: item.category_name || 'Transaction',
        icon: item.category_icon || 'Package',
        color: item.category_color || '#6B7280',
        scope: item.category_scope,
      },
      accounts: { id: item.account_id, name: item.account_name || 'Account' },
    };
    newTxCache[monthKey] = [rehydratedTx, ...currentList];
  }

  for (const tr of trQueue) {
    const monthKey = getMonthKeyFromDateString(tr.transaction_date);
    const currentList = newTxCache[monthKey] || [];
    const outId = `${tr.id}_out`;
    const inId = `${tr.id}_in`;
    if (currentList.some((t) => t.id === outId || t.id === inId || t.id === tr.id)) continue;
    hasChanges = true;
    const fromName = tr.from_account_name || 'Account';
    const toName = tr.to_account_name || 'Account';
    const nowIso = tr.created_at_local || fallbackNow;
    newTxCache[monthKey] = [
      {
        id: outId,
        type: 'expense',
        amount: tr.amount,
        note: tr.note ? `Transfer to ${toName}: ${tr.note}` : `Transfer to ${toName}`,
        transaction_date: tr.transaction_date,
        created_at: nowIso,
        isPending: true,
        is_settled: true,
        affectsCache: false,
        categories: TRANSFER_CATEGORY,
        accounts: { id: tr.from_account_id, name: fromName },
      },
      {
        id: inId,
        type: 'income',
        amount: tr.amount,
        note: tr.note ? `Transfer from ${fromName}: ${tr.note}` : `Transfer from ${fromName}`,
        transaction_date: tr.transaction_date,
        created_at: nowIso,
        isPending: true,
        is_settled: true,
        affectsCache: false,
        categories: TRANSFER_CATEGORY,
        accounts: { id: tr.to_account_id, name: toName },
      },
      ...currentList,
    ];
  }

  return hasChanges ? { txCache: newTxCache } : {};
}
```

`src/lib/store/use-app-store.ts`:
```ts
'use client';

import { create } from 'zustand';
import {
  applyAddTransaction,
  applyAddTransfer,
  applyDeleteTransaction,
  applyDeleteTransfer,
  applyMarkTransactionSynced,
  applySettleTransaction,
} from './optimistic-reducers';
import { applyRehydrateOfflineQueue } from './rehydrate-reducer';
import type {
  AppStoreState,
  CachedCounts,
  CachedMonthSummary,
  CachedTransaction,
  RehydratedOfflineTransfer,
  RehydratedOfflineTx,
} from './store-types';

export type {
  AppStoreState,
  CachedCounts,
  CachedMonthSummary,
  CachedTransaction,
  RehydratedOfflineTransfer,
  RehydratedOfflineTx,
};

export const useAppStore = create<AppStoreState>((set) => ({
  txCache: {},
  summaryCache: {},
  healthCache: {},
  countsCache: {},
  dashboardTotalBalance: null,
  dashboardIncome: null,
  dashboardExpense: null,

  setTransactionsForMonth: (key, txs) =>
    set((state) => ({ txCache: { ...state.txCache, [key]: txs } })),
  setSummaryForMonth: (key, summary) =>
    set((state) => ({ summaryCache: { ...state.summaryCache, [key]: summary } })),
  setHealthForMonth: (key, health) =>
    set((state) => ({ healthCache: { ...state.healthCache, [key]: health } })),
  setCountsForMonth: (key, counts) =>
    set((state) => ({ countsCache: { ...state.countsCache, [key]: counts } })),
  setDashboardCache: (balance, income, expense) =>
    set({ dashboardTotalBalance: balance, dashboardIncome: income, dashboardExpense: expense }),

  optimisticAddTransaction: (tx) => set((state) => applyAddTransaction(state, tx)),
  optimisticAddTransfer: (params) => set((state) => applyAddTransfer(state, params)),
  markTransactionSynced: (tempId, realId) =>
    set((state) => applyMarkTransactionSynced(state, tempId, realId)),
  optimisticSettleTransaction: (id, amount, type) =>
    set((state) => applySettleTransaction(state, id, amount, type)),
  optimisticDeleteTransaction: (id, monthKey) =>
    set((state) => applyDeleteTransaction(state, id, monthKey)),
  optimisticDeleteTransfer: (transferId, monthKey) =>
    set((state) => applyDeleteTransfer(state, transferId, monthKey)),
  rehydrateOfflineQueue: (txQueue, trQueue = []) =>
    set((state) => applyRehydrateOfflineQueue(state, txQueue, trQueue)),
}));
```

- [x] **Step 4: Run test to verify pass & check LOC**

Run: `npx tsx --test src/lib/__tests__/app-store.test.ts && wc -l src/lib/store/*.ts`  
Expected: PASS (`4` tests, `0` failures) and every file `<= 250 LOC`.

---

### Task 4: Migrate Legacy Test Wrappers to `node:test` & Gate Destructive RLS Tests

**Files:**
- Modify: `src/lib/__tests__/auth-validation.test.ts` (`lines 1-18, 185`)
- Modify: `src/lib/__tests__/financial-health.test.ts` (`lines 1-14, 43`)
- Modify: `src/lib/__tests__/rls.test.ts` (`lines 15-20, 63-70, 224-231`)
- Modify: `package.json` (`lines 13-16`)

- [x] **Step 1: Replace custom `test()` wrapper in `src/lib/__tests__/auth-validation.test.ts`**

Remove lines `10–18` (custom `function test(...)`) and line `185` (`console.log(...)`), and import `{ test } from 'node:test';` right after line `1`.

- [x] **Step 2: Replace custom `test()` wrapper & pin `referenceDate` in `src/lib/__tests__/financial-health.test.ts`**

Replace lines `1–14` and remove line `43`:
```ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateFinancialHealth } from '../financial-health';

test('excellent score when savings 30% + under budget + runway 60d + no overdue', () => {
  const ref = new Date('2026-12-15T05:00:00.000Z');
  const r = calculateFinancialHealth({
    income: 10000,
    expense: 7000,
    totalBalance: 30000,
    totalBudget: 8000,
    totalBudgetSpent: 5000,
    hasOverdueBills: false,
    month: 12,
    year: 2026,
    referenceDate: ref,
  });
  assert.ok(r.score >= 70);
  assert.equal(r.isPastMonth, false);
});
```

- [x] **Step 3: Gate `rls.test.ts` Tests 2 & 3 behind `SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS === '1'` and add `package.json` scripts**

In `src/lib/__tests__/rls.test.ts`:
- After `const databaseUrl = process.env.DATABASE_URL;`, add:
  ```ts
  const allowDestructive = process.env.SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS === '1';
  ```
- In Test 2 `skip` condition, require `!allowDestructive` in addition to `!url || !anon || !serviceRoleKey` (message: `'set SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS=1 with non-prod SUPABASE_SERVICE_ROLE_KEY'`).
- In Test 3 `skip` condition, require `!allowDestructive` in addition to `!url || !anon || !serviceRoleKey || !databaseUrl` (message: `'set SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS=1 with non-prod Supabase env vars and DATABASE_URL'`).

In `package.json` under `"scripts"`, add after `"test:smoke"`:
```json
    "test:rls:anon": "tsx --env-file=.env.local --test --test-name-pattern=\"blocks unauthenticated anon\" src/lib/__tests__/rls.test.ts",
    "test:rls": "tsx --env-file=.env.local --test src/lib/__tests__/rls.test.ts",
```

- [x] **Step 4: Verify test suite reports all 22 migrated cases individually**

Run: `npx tsx --test src/lib/__tests__/auth-validation.test.ts src/lib/__tests__/financial-health.test.ts src/lib/__tests__/rls.test.ts`  
Expected: `22` passed (`17` auth + `5` health), `3` skipped (`rls.test.ts`), `0` failed.

---

### Task 5: Drift Enforcement, Docs Sync & Full Verification

**Files:**
- Modify: `scripts/drift-check.ts` (`COORDINATOR_FILES`)
- Modify: `docs/architecture-system-invariants.md` (`lines 83, 85, 122`)

- [x] **Step 1: Register all new/slimmed modules in `scripts/drift-check.ts` (`hardFail: true`)**

Add to `COORDINATOR_FILES`:
```ts
  { file: "src/lib/offline-sync/types.ts", hardFail: true },
  { file: "src/lib/offline-sync/queue-storage.ts", hardFail: true },
  { file: "src/lib/offline-sync/sync-runner.ts", hardFail: true },
  { file: "src/lib/offline-sync.ts", hardFail: true },
  { file: "src/lib/store/store-types.ts", hardFail: true },
  { file: "src/lib/store/optimistic-reducers.ts", hardFail: true },
  { file: "src/lib/store/rehydrate-reducer.ts", hardFail: true },
  { file: "src/lib/store/use-app-store.ts", hardFail: true },
```

- [x] **Step 2: Fix retry description & god-file list in `docs/architecture-system-invariants.md`**

- Remove `src/lib/offline-sync.ts (508 lines)` and `src/lib/store/use-app-store.ts (463 lines)` from the god-file list (note them under extracted modules `<= 250 LOC`).
- Replace line `122` (`├── Retry with exponential backoff (Max 3 attempts)`) with:
  `├── Retain for next sync pass on transient error (Max 3 attempts; no immediate retry loop)`

- [x] **Step 3: Run all mandatory verification gates**

```bash
npm run drift:check
npm test
npm run lint
npm run build:check
npm run build
```
*(Optional when network + `.env.local` are ready: `npm run test:rls:anon`.)*  
Expected: `drift:check` `✅ No drift detected`, `npm test` `0` failures (`3` env-gated skips in `rls.test.ts`), `lint` `0` errors, `build:check` `0` errors, `build` exit `0`.

- [x] **Step 4: Update `docs/SESSION_STATE.md`, `docs/audit-remaining-issues.md`, and `CHANGELOG.md`, then commit**

Commit trailer must reference:
```text
Spec: docs/superpowers/specs/2026-12-18-offline-sync-store-testability-design.md
Plan: docs/superpowers/plans/2026-12-18-offline-sync-store-testability.md
Refs: ADR-0003
```



