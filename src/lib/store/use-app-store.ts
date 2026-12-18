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
