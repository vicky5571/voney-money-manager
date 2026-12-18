"use server";

import { createClient } from "@/lib/supabase/server";
import { withAuthDb } from "@/lib/db/auth-db";
import { getDashboardAnalyticsInTx } from "@/lib/db/dashboard-analytics";
import type { FinancialHealthResult } from "@/lib/financial-health";

export type { FinancialHealthResult };

export interface CategoryBudgetStatus {
  id: string;
  categoryName: string;
  categoryIcon: string;
  categoryColor: string;
  budgetAmount: number;
  spentAmount: number;
  percentage: number;
  isOver: boolean;
  isNear: boolean;
}

export interface BusinessSummary {
  revenue: number;
  expenses: number;
  netProfit: number;
  profitMargin: number;
  transactionCount: number;
  hasBusinessActivity: boolean;
}

export interface SpendingInsight {
  type: "warning" | "info" | "positive";
  headline: string;
  subtext: string;
  spendingRate: number | null;
  topCategory: {
    name: string;
    amount: number;
    percentage: number;
    icon: string;
    color: string;
  } | null;
}

export async function getDashboardData() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  return withAuthDb(user.id, (tx) => getDashboardAnalyticsInTx(tx, user.id));
}
