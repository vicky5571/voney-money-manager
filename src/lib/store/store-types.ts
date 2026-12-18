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
