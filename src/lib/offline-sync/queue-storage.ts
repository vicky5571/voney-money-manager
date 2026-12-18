import {
  DEAD_LETTER_QUEUE_KEY, MAX_NOTE_LEN, MAX_QUEUE_SIZE, TRANSFER_QUEUE_KEY, TX_QUEUE_KEY,
  getCorruptBackupKey, isValidOfflineTransfer, isValidOfflineTx, isValidUuid,
  type DeadLetterItem, type OfflineStorage, type OfflineTransactionItem,
  type OfflineTransferItem, type QueueStorage, type QueueStorageDeps,
} from './types';

function assertCommonEntryFields(item: { amount: number; note?: string; transaction_date: string }) {
  if (!Number.isFinite(item.amount) || item.amount <= 0 || item.amount > 1e12) {
    throw new Error('Invalid amount');
  }
  if (item.note && item.note.length > MAX_NOTE_LEN) throw new Error('Note too long');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(item.transaction_date)) throw new Error('Invalid date');
}

function backupCorruptPayload(
  storage: OfflineStorage,
  key: string,
  raw: string,
  dispatchEvent: QueueStorageDeps['dispatchEvent'],
) {
  const backupKey = getCorruptBackupKey(key);
  try {
    if (storage.getItem(backupKey) === null) storage.setItem(backupKey, raw);
    dispatchEvent('voney:offline-queue-corrupted', { key, backupKey });
  } catch (err) {
    console.error('Failed to preserve corrupt offline queue:', err);
  }
}

/** Creates an injectable localStorage-backed offline queue and dead-letter store. */
export function createQueueStorage(deps: QueueStorageDeps): QueueStorage {
  let cachedCount: number | null = null;
  const invalidateCache = () => { cachedCount = null; };
  const requireStorage = () => {
    const storage = deps.getStorage();
    if (!storage) throw new Error('Offline storage unavailable');
    return storage;
  };

  function readQueue<T>(key: string, validator: (v: unknown) => v is T): T[] {
    const storage = deps.getStorage();
    if (!storage) return [];
    let raw: string | null = null;
    try { raw = storage.getItem(key); } catch { return []; }
    if (!raw) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        backupCorruptPayload(storage, key, raw, deps.dispatchEvent);
        return [];
      }
      const valid = parsed.filter(validator);
      if (valid.length < parsed.length) backupCorruptPayload(storage, key, raw, deps.dispatchEvent);
      return valid.slice(0, MAX_QUEUE_SIZE);
    } catch {
      backupCorruptPayload(storage, key, raw, deps.dispatchEvent);
      return [];
    }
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

  function pushQueueItem<T>(key: string, queue: T[], item: T, fullMsg: string): T {
    if (queue.length >= MAX_QUEUE_SIZE) throw new Error(fullMsg);
    queue.push(item);
    requireStorage().setItem(key, JSON.stringify(queue));
    invalidateCache();
    deps.dispatchEvent('voney:offline-queue-updated');
    return item;
  }

  const getOfflineTxQueue = () => readQueue(TX_QUEUE_KEY, isValidOfflineTx);
  const getOfflineTransferQueue = () => readQueue(TRANSFER_QUEUE_KEY, isValidOfflineTransfer);

  function getOfflineQueueCount(): number {
    if (cachedCount !== null) return cachedCount;
    const storage = deps.getStorage();
    if (!storage) return 0;
    try {
      if (!storage.getItem(TX_QUEUE_KEY) && !storage.getItem(TRANSFER_QUEUE_KEY)) {
        return (cachedCount = 0);
      }
      return (cachedCount = getOfflineTxQueue().length + getOfflineTransferQueue().length);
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
    assertCommonEntryFields(item);
    requireStorage();
    const newItem: OfflineTransactionItem = {
      ...item,
      is_settled: item.is_settled !== undefined ? item.is_settled : true,
      note: item.note?.slice(0, MAX_NOTE_LEN),
      id: item.id && isValidUuid(item.id) ? item.id : deps.generateId(),
      created_at_local: deps.nowIso(),
    };
    return pushQueueItem(
      TX_QUEUE_KEY,
      getOfflineTxQueue(),
      newItem,
      'Offline queue full (50 max) - sync or clear first',
    );
  }

  function saveOfflineTransfer(
    item: Omit<OfflineTransferItem, 'id' | 'created_at_local'> & { id?: string },
  ): OfflineTransferItem {
    if (!isValidUuid(item.from_account_id) || !isValidUuid(item.to_account_id)) {
      throw new Error('Invalid ID format');
    }
    if (item.from_account_id === item.to_account_id) throw new Error('Source/dest must differ');
    assertCommonEntryFields(item);
    requireStorage();
    const newItem: OfflineTransferItem = {
      ...item,
      note: item.note?.slice(0, MAX_NOTE_LEN),
      id: item.id || `offline_tr_${deps.generateId()}`,
      created_at_local: deps.nowIso(),
    };
    return pushQueueItem(TRANSFER_QUEUE_KEY, getOfflineTransferQueue(), newItem, 'Offline queue full (50 max)');
  }

  const updateRetry = <T extends { id: string }>(
    key: string, items: T[], id: string, retryCount: number, errorMsg: string, label: string,
  ) =>
    writeQueueUpdate(
      key,
      items.map((i) => (i.id === id ? { ...i, retry_count: retryCount, last_error: errorMsg } : i)),
      label,
      false,
    );

  function getDeadLetterQueue(): DeadLetterItem[] {
    const storage = deps.getStorage();
    if (!storage) return [];
    try {
      const raw = storage.getItem(DEAD_LETTER_QUEUE_KEY);
      const parsed: unknown = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? (parsed as DeadLetterItem[]).slice(0, MAX_QUEUE_SIZE) : [];
    } catch {
      return [];
    }
  }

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

  return {
    getOfflineTxQueue,
    getOfflineTransferQueue,
    getOfflineQueueCount,
    invalidateCache,
    saveOfflineTransaction,
    saveOfflineTransfer,
    removeOfflineTx: (id) =>
      writeQueueUpdate(TX_QUEUE_KEY, getOfflineTxQueue().filter((i) => i.id !== id), 'tx offline queue', true),
    removeOfflineTransfer: (id) => {
      const rootId = id.replace(/_(out|in)$/, '');
      writeQueueUpdate(
        TRANSFER_QUEUE_KEY,
        getOfflineTransferQueue().filter((i) => i.id !== rootId && i.id !== id),
        'transfer offline queue',
        true,
      );
    },
    updateOfflineTxRetry: (id, retryCount, errorMsg) =>
      updateRetry(TX_QUEUE_KEY, getOfflineTxQueue(), id, retryCount, errorMsg, 'tx retry count'),
    updateOfflineTransferRetry: (id, retryCount, errorMsg) =>
      updateRetry(TRANSFER_QUEUE_KEY, getOfflineTransferQueue(), id, retryCount, errorMsg, 'transfer retry count'),
    getDeadLetterQueue,
    getDeadLetterCount: () => getDeadLetterQueue().length,
    saveToDeadLetterQueue: (deadItem) =>
      writeDeadLetter([deadItem, ...getDeadLetterQueue().filter((d) => d.id !== deadItem.id)].slice(0, MAX_QUEUE_SIZE)),
    dismissDeadLetterItem: (id) => writeDeadLetter(getDeadLetterQueue().filter((d) => d.id !== id)),
    clearDeadLetterQueue: () => {
      const storage = deps.getStorage();
      if (!storage) return;
      try {
        storage.removeItem(DEAD_LETTER_QUEUE_KEY);
        deps.dispatchEvent('voney:dead-letter-updated', { count: 0 });
      } catch (err) {
        console.error('Failed to clear dead-letter queue:', err);
      }
    },
  };
}
