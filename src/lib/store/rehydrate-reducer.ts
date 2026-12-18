import { getMonthKeyFromDateString } from '@/lib/utils';
import { buildTransferCachePair } from './optimistic-reducers';
import type {
  AppStoreData,
  CachedTransaction,
  RehydratedOfflineTransfer,
  RehydratedOfflineTx,
} from './store-types';

/** Inserts missing offline queue entries into `txCache` with `affectsCache: false`. */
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
    const [outTx, inTx] = buildTransferCachePair({
      id: tr.id,
      fromAccount: { id: tr.from_account_id, name: tr.from_account_name || 'Account' },
      toAccount: { id: tr.to_account_id, name: tr.to_account_name || 'Account' },
      amount: tr.amount,
      transaction_date: tr.transaction_date,
      note: tr.note,
      createdAt: tr.created_at_local || fallbackNow,
      affectsCache: false,
    });
    newTxCache[monthKey] = [outTx, inTx, ...currentList];
  }

  return hasChanges ? { txCache: newTxCache } : {};
}
