import { getJakartaDateParts, getMonthKeyFromDateString } from '@/lib/utils';
import type { AppStoreData, CachedTransaction } from './store-types';

export const TRANSFER_CATEGORY = { name: 'Transfer', icon: 'ArrowRightLeft', color: '#14B8A6' };

function currentJakartaMonthKey(): string {
  const { month, year } = getJakartaDateParts();
  return `${month}-${year}`;
}

export function buildTransferCachePair(params: {
  id: string;
  fromAccount: { id: string; name: string };
  toAccount: { id: string; name: string };
  amount: number;
  transaction_date: string;
  note?: string | null;
  createdAt: string;
  affectsCache?: boolean;
}): [CachedTransaction, CachedTransaction] {
  const { id, fromAccount, toAccount, amount, transaction_date, note, createdAt, affectsCache } = params;
  const outTx: CachedTransaction = {
    id: `${id}_out`,
    type: 'expense',
    amount,
    note: note ? `Transfer to ${toAccount.name}: ${note}` : `Transfer to ${toAccount.name}`,
    transaction_date,
    created_at: createdAt,
    isPending: true,
    is_settled: true,
    ...(affectsCache !== undefined ? { affectsCache } : {}),
    categories: TRANSFER_CATEGORY,
    accounts: { id: fromAccount.id, name: fromAccount.name },
  };
  const inTx: CachedTransaction = {
    id: `${id}_in`,
    type: 'income',
    amount,
    note: note ? `Transfer from ${fromAccount.name}: ${note}` : `Transfer from ${fromAccount.name}`,
    transaction_date,
    created_at: createdAt,
    isPending: true,
    is_settled: true,
    ...(affectsCache !== undefined ? { affectsCache } : {}),
    categories: TRANSFER_CATEGORY,
    accounts: { id: toAccount.id, name: toAccount.name },
  };
  return [outTx, inTx];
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
  const newExpense = tx.type === 'expense' ? currentSummary.expense + tx.amount : currentSummary.expense;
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
  const [outTx, inTx] = buildTransferCachePair({
    ...params,
    createdAt: options.nowIso ?? new Date().toISOString(),
  });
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
        return { ...t, id: realId && t.id === tempId ? realId : t.id, isPending: false };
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
        if ((t.is_settled ?? true) === false) wasUnsettled = true;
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

  return { txCache: changed ? newTxCache : state.txCache, dashboardTotalBalance: newBalance };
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
  const newIncome = tx.type === 'income' ? Math.max(0, currentSummary.income - tx.amount) : currentSummary.income;
  const newExpense = tx.type === 'expense' ? Math.max(0, currentSummary.expense - tx.amount) : currentSummary.expense;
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
