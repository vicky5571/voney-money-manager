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
