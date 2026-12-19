import { fromCents, toCents } from "@/lib/utils";
import { formatAccountDisplayName } from "@/lib/accounts/account-label";
import type { SortedExpenseCategory } from "./monthly-summary";
import type { SpendingInsight } from "@/app/actions/dashboard";

/** Builds the dashboard spending rate and top-category headline insight. */
export function buildSpendingInsight(params: {
  income: number;
  expense: number;
  sortedCategories: SortedExpenseCategory[];
}): SpendingInsight | null {
  const { income, expense, sortedCategories } = params;
  const topCategoryData = sortedCategories[0] ?? null;
  const topCategory =
    topCategoryData && expense > 0
      ? {
          ...topCategoryData,
          percentage: Math.round((topCategoryData.amount / expense) * 100),
        }
      : null;

  const spendingRate = income > 0 ? Math.round((expense / income) * 100) : null;
  if (spendingRate !== null) {
    if (spendingRate > 100) {
      return {
        type: "warning",
        headline: `You spent ${spendingRate}% of monthly income`,
        subtext: topCategory
          ? `Top category: ${topCategory.name} (${topCategory.percentage}% of spending)`
          : "Expenses exceed your income this month",
        spendingRate,
        topCategory,
      };
    }
    if (spendingRate >= 80) {
      return {
        type: "warning",
        headline: `You spent ${spendingRate}% of monthly income`,
        subtext: topCategory
          ? `Top category: ${topCategory.name} (${topCategory.percentage}% of spending)`
          : "Approaching monthly income limit",
        spendingRate,
        topCategory,
      };
    }
    return {
      type: "positive",
      headline: `You spent ${spendingRate}% of monthly income`,
      subtext: topCategory
        ? `Top category: ${topCategory.name} (${topCategory.percentage}%)`
        : `Great pace! ${100 - spendingRate}% of income preserved`,
      spendingRate,
      topCategory,
    };
  }

  if (topCategory) {
    return {
      type: "info",
      headline: `Top expense: ${topCategory.name}`,
      subtext: `${topCategory.percentage}% of total expenses this month`,
      spendingRate: null,
      topCategory,
    };
  }
  return null;
}

/** Shapes recurring bill rows into the UI response shape expected by dashboard components. */
export function mapUpcomingBills(
  rows: Array<{
    id: string;
    name: string;
    amount: string;
    frequency: string;
    nextDueDate: string;
    catId: string | null;
    catName: string | null;
    catIcon: string | null;
    catColor: string | null;
    accId: string | null;
    accName: string | null;
  }>,
) {
  return rows.map((bill) => ({
    id: bill.id,
    name: bill.name,
    amount: Number(fromCents(toCents(bill.amount))),
    frequency: bill.frequency,
    next_due_date: bill.nextDueDate,
    categories: bill.catName
      ? {
          id: bill.catId ?? undefined,
          name: bill.catName,
          icon: bill.catIcon ?? "Package",
          color: bill.catColor ?? "#10B981",
        }
      : null,
    accounts: bill.accName
      ? { id: bill.accId ?? undefined, name: bill.accName }
      : null,
  }));
}

/** Shapes recent transaction rows into the snake-cased UI DTO expected by dashboard components. */
export function mapRecentTransactions(
  rows: Array<{
    id: string;
    type: string;
    amount: string;
    note: string | null;
    transactionDate: string;
    isSettled: boolean;
    catId: string | null;
    catName: string | null;
    catIcon: string | null;
    catColor: string | null;
    catScope: string | null;
    accId: string | null;
    accName: string | null;
    accDeletedAt: Date | string | null;
  }>,
) {
  return rows.map((r) => ({
    id: r.id,
    type: r.type as "income" | "expense",
    amount: Number(fromCents(toCents(r.amount))),
    note: r.note,
    transaction_date: r.transactionDate,
    is_settled: r.isSettled,
    categories: r.catName
      ? {
          id: r.catId ?? undefined,
          name: r.catName,
          icon: r.catIcon ?? "Package",
          color: r.catColor ?? "#10B981",
          scope: r.catScope ?? "personal",
        }
      : null,
    accounts: r.accName
      ? {
          id: r.accId ?? undefined,
          name: formatAccountDisplayName(r.accName, r.accDeletedAt),
        }
      : null,
  }));
}
