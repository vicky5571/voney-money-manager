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

/** Rehydrates pending offline items into Zustand `txCache` across browser reloads. */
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
