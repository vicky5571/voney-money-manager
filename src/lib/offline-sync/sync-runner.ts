import { getMonthKeyFromDateString } from '@/lib/utils';
import { MAX_RETRY_COUNT, isValidUuid, type SyncResult, type SyncRunnerDeps } from './types';

/** Checks whether an error message represents a permanent (non-retryable) failure. */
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

/** Creates a mutex-guarded sync runner that never burns retries within the same pass. */
export function createSyncRunner(deps: SyncRunnerDeps) {
  let activeSyncPromise: Promise<SyncResult> | null = null;

  function handleSyncFailure(params: {
    kind: 'transaction' | 'transfer';
    id: string;
    date: string;
    retryCount: number;
    errorMsg: string;
    item: Parameters<SyncRunnerDeps['storage']['saveToDeadLetterQueue']>[0]['item'];
    errors: string[];
  }) {
    const { kind, id, date, retryCount, errorMsg, item, errors } = params;
    const nextRetryCount = retryCount + 1;
    if (isPermanentError(errorMsg) || nextRetryCount >= MAX_RETRY_COUNT) {
      if (kind === 'transaction') deps.storage.removeOfflineTx(id);
      else deps.storage.removeOfflineTransfer(id);
      deps.storage.saveToDeadLetterQueue({
        id,
        kind,
        item: { ...item, retry_count: nextRetryCount, last_error: errorMsg },
        failed_at: deps.nowIso(),
        error: errorMsg,
        retry_count: nextRetryCount,
      });
      try {
        const monthKey = getMonthKeyFromDateString(date);
        if (kind === 'transaction') deps.store.revertTransaction(id, monthKey);
        else deps.store.revertTransfer(id, monthKey);
      } catch {
        // Ignore store revert failure
      }
      errors.push(`Quarantined un-syncable ${kind} (${errorMsg})`);
    } else {
      if (kind === 'transaction') deps.storage.updateOfflineTxRetry(id, nextRetryCount, errorMsg);
      else deps.storage.updateOfflineTransferRetry(id, nextRetryCount, errorMsg);
      errors.push(errorMsg);
    }
  }

  async function runSinglePass(): Promise<SyncResult> {
    let syncedCount = 0;
    const errors: string[] = [];
    const attemptedTxIds = new Set<string>();
    const attemptedTrIds = new Set<string>();
    let processedAny = false;

    while (deps.isOnline()) {
      const txQueue = deps.storage.getOfflineTxQueue().filter((t) => !attemptedTxIds.has(t.id));
      const trQueue = deps.storage.getOfflineTransferQueue().filter((t) => !attemptedTrIds.has(t.id));
      if (txQueue.length === 0 && trQueue.length === 0) break;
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
          handleSyncFailure({
            kind: 'transaction',
            id: tx.id,
            date: tx.transaction_date,
            retryCount: tx.retry_count ?? 0,
            errorMsg: err instanceof Error ? err.message : 'Failed to sync transaction',
            item: tx,
            errors,
          });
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
          handleSyncFailure({
            kind: 'transfer',
            id: tr.id,
            date: tr.transaction_date,
            retryCount: tr.retry_count ?? 0,
            errorMsg: err instanceof Error ? err.message : 'Failed to sync transfer',
            item: tr,
            errors,
          });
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
    if (activeSyncPromise) return activeSyncPromise;
    if (!deps.isOnline()) return { syncedCount: 0, errors: ['Device is offline'] };

    activeSyncPromise = runSinglePass().finally(() => {
      activeSyncPromise = null;
    });
    return activeSyncPromise;
  }

  function triggerBackgroundSync() {
    if (!deps.isOnline() || activeSyncPromise) return;
    syncOfflineQueue().catch((err) => {
      if (deps.onBackgroundError) deps.onBackgroundError(err);
      else console.warn('Background sync encountered an error:', err);
    });
  }

  return {
    syncOfflineQueue,
    triggerBackgroundSync,
    isSyncing: () => activeSyncPromise !== null,
  };
}
