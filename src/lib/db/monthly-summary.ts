import { and, eq, gte, isNull, lte, sql } from "drizzle-orm";
import type { AuthDbTx } from "./auth-db";
import { notTransferSql } from "./predicates";
import { categories, transactions } from "./schema";
import { fromCents, toCents } from "@/lib/utils";

export interface MonthlyCategoryBucket {
  categoryId: string;
  categoryName: string;
  categoryIcon: string;
  categoryColor: string;
  scope: string;
  type: string;
  totalAmount: string;
  txCount: number;
}

export interface SortedExpenseCategory {
  name: string;
  icon: string;
  color: string;
  amount: number;
}

export interface MonthlyCashflowSummary {
  personalIncome: number;
  personalExpense: number;
  businessRevenue: number;
  businessExpenses: number;
  businessNetProfit: number;
  businessProfitMargin: number;
  businessTransactionCount: number;
  hasBusinessActivity: boolean;
  effectiveIncome: number;
  net: number;
  sortedCategories: SortedExpenseCategory[];
}

export function computeMonthlyCashflowFromBuckets(
  buckets: MonthlyCategoryBucket[],
): MonthlyCashflowSummary {
  let personalIncomeCents = 0;
  let personalExpenseCents = 0;
  let businessRevCents = 0;
  let businessExpCents = 0;
  let businessTxCount = 0;

  const expenseByCategory = new Map<
    string,
    { name: string; icon: string; color: string; cents: number }
  >();

  for (const row of buckets) {
    const cents = toCents(row.totalAmount);
    const isBusiness = row.scope === "business";

    if (isBusiness) {
      businessTxCount += Number(row.txCount);
      if (row.type === "income") businessRevCents += cents;
      else if (row.type === "expense") businessExpCents += cents;
      continue;
    }

    if (row.type === "income") {
      personalIncomeCents += cents;
    } else if (row.type === "expense") {
      personalExpenseCents += cents;
      const existing = expenseByCategory.get(row.categoryId);
      if (existing) {
        existing.cents += cents;
      } else {
        expenseByCategory.set(row.categoryId, {
          name: row.categoryName || "Other",
          icon: row.categoryIcon || "Package",
          color: row.categoryColor || "#10B981",
          cents,
        });
      }
    }
  }

  const businessNetProfitCents = businessRevCents - businessExpCents;
  const effectiveBusinessProfitCents =
    businessNetProfitCents > 0 ? businessNetProfitCents : 0;
  const effectiveIncomeCents = personalIncomeCents + effectiveBusinessProfitCents;

  const personalIncome = Number(fromCents(personalIncomeCents));
  const personalExpense = Number(fromCents(personalExpenseCents));
  const businessRevenue = Number(fromCents(businessRevCents));
  const businessExpenses = Number(fromCents(businessExpCents));
  const businessNetProfit = Number(fromCents(businessNetProfitCents));
  const effectiveIncome = Number(fromCents(effectiveIncomeCents));
  const net = Number(fromCents(effectiveIncomeCents - personalExpenseCents));

  const businessProfitMargin =
    businessRevenue > 0
      ? Math.round(((businessRevenue - businessExpenses) / businessRevenue) * 100)
      : 0;

  const sortedCategories = Array.from(expenseByCategory.values())
    .map((c) => ({
      name: c.name,
      icon: c.icon,
      color: c.color,
      amount: Number(fromCents(c.cents)),
    }))
    .sort((a, b) => b.amount - a.amount);

  return {
    personalIncome,
    personalExpense,
    businessRevenue,
    businessExpenses,
    businessNetProfit,
    businessProfitMargin,
    businessTransactionCount: businessTxCount,
    hasBusinessActivity:
      businessTxCount > 0 || businessRevenue > 0 || businessExpenses > 0,
    effectiveIncome,
    net,
    sortedCategories,
  };
}

/** Aggregates monthly personal and business cashflow inside an authenticated Drizzle transaction. */
export async function getMonthlyCashflowInTx(
  tx: AuthDbTx,
  userId: string,
  startDate: string,
  endDate: string,
): Promise<MonthlyCashflowSummary> {
  const rows = await tx
    .select({
      categoryId: transactions.categoryId,
      categoryName: categories.name,
      categoryIcon: categories.icon,
      categoryColor: categories.color,
      scope: categories.scope,
      type: transactions.type,
      totalAmount: sql<string>`COALESCE(SUM(${transactions.amount}), 0)::text`,
      txCount: sql<number>`COUNT(*)::int`,
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .where(
      and(
        eq(transactions.userId, userId),
        isNull(transactions.deletedAt),
        gte(transactions.transactionDate, startDate),
        lte(transactions.transactionDate, endDate),
        notTransferSql,
      ),
    )
    .groupBy(
      transactions.categoryId,
      categories.name,
      categories.icon,
      categories.color,
      categories.scope,
      transactions.type,
    );

  return computeMonthlyCashflowFromBuckets(rows);
}
