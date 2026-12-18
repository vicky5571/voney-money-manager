import type { AuthDbTx } from "./auth-db";
import { mapDashboardBudgets } from "./budget-mappers";
import {
  buildSpendingInsight,
  mapRecentTransactions,
  mapUpcomingBills,
} from "./dashboard-formatters";
import { fetchDashboardQueries } from "./dashboard-queries";
import { getMonthlyCashflowInTx } from "./monthly-summary";
import { calculateFinancialHealth } from "@/lib/financial-health";
import {
  addDaysToDateString,
  formatCalendarDate,
  fromCents,
  getJakartaDateParts,
  getJakartaMonthRange,
  getJakartaToday,
  sumAmounts,
  toCents,
} from "@/lib/utils";
import type { BusinessSummary } from "@/app/actions/dashboard";

/** Computes the complete dashboard analytics payload inside an authenticated Drizzle transaction. */
export async function getDashboardAnalyticsInTx(
  tx: AuthDbTx,
  userId: string,
) {
  const { month: currentMonth, year: currentYear } = getJakartaDateParts();
  const { startDate: firstOfMonth, endDate: lastOfMonth } =
    getJakartaMonthRange(currentMonth, currentYear);
  const today = getJakartaToday();
  const trendStartDate = addDaysToDateString(today, -29);
  const prevMonth = currentMonth === 1 ? 12 : currentMonth - 1;
  const prevYear = currentMonth === 1 ? currentYear - 1 : currentYear;
  const { startDate: firstOfPrevMonth, endDate: lastOfPrevMonth } =
    getJakartaMonthRange(prevMonth, prevYear);

  const [monthlySummary, queries] = await Promise.all([
    getMonthlyCashflowInTx(tx, userId, firstOfMonth, lastOfMonth),
    fetchDashboardQueries(tx, userId, {
      firstOfMonth,
      lastOfMonth,
      today,
      trendStartDate,
      firstOfPrevMonth,
      lastOfPrevMonth,
    }),
  ]);

  const normalizedAccounts = queries.accountRows.map((a) => ({
    id: a.id,
    name: a.name,
    type: a.type as "cash" | "bank" | "e-wallet",
    icon: a.icon,
    balance: Number(fromCents(toCents(a.balance))),
  }));
  const totalBalance = sumAmounts(queries.accountRows.map((a) => a.balance));

  const spendingByDate: Record<string, number> = {};
  for (const row of queries.trendRows) {
    spendingByDate[row.transactionDate] = Number(fromCents(toCents(row.total)));
  }

  const spendingTrend = Array.from({ length: 30 }, (_, index) => {
    const rawDate = addDaysToDateString(trendStartDate, index);
    return {
      date: rawDate,
      label: formatCalendarDate(rawDate, { month: "short", day: "numeric" }),
      amount: spendingByDate[rawDate] ?? 0,
    };
  });

  const income = monthlySummary.effectiveIncome;
  const expense = monthlySummary.personalExpense;

  const businessSummary: BusinessSummary = {
    revenue: monthlySummary.businessRevenue,
    expenses: monthlySummary.businessExpenses,
    netProfit: monthlySummary.businessNetProfit,
    profitMargin: monthlySummary.businessProfitMargin,
    transactionCount: monthlySummary.businessTransactionCount,
    hasBusinessActivity: monthlySummary.hasBusinessActivity,
  };

  const { totalBudget, totalBudgetSpent, categoryBudgets } =
    mapDashboardBudgets(queries.budgetRows);

  const spendingInsight = buildSpendingInsight({
    income,
    expense,
    sortedCategories: monthlySummary.sortedCategories,
  });

  const prevMonthExpense = Number(
    fromCents(toCents(queries.prevExpenseTotal)),
  );
  const momComparison =
    prevMonthExpense > 0
      ? {
          lastMonthTotal: prevMonthExpense,
          diffPercentage: Math.round(
            ((expense - prevMonthExpense) / prevMonthExpense) * 100,
          ),
          isLower: expense < prevMonthExpense,
        }
      : null;

  const categorySpendingBreakdown = monthlySummary.sortedCategories.map(
    (cat) => ({
      name: cat.name,
      amount: cat.amount,
      percentage: expense > 0 ? Math.round((cat.amount / expense) * 100) : 0,
      color: cat.color,
      icon: cat.icon,
    }),
  );

  const upcomingBills = mapUpcomingBills(queries.upcomingBillsRows);
  const hasOverdueBills = upcomingBills.some(
    (bill) => bill.next_due_date < today,
  );

  const financialHealth = calculateFinancialHealth({
    income,
    expense,
    totalBalance,
    totalBudget,
    totalBudgetSpent,
    hasOverdueBills,
  });

  const recentTransactions = mapRecentTransactions(queries.recentTxRows);

  return {
    totalBalance,
    income,
    expense,
    accounts: normalizedAccounts,
    hasAccount: normalizedAccounts.length > 0,
    hasTransaction: queries.txCount > 0,
    hasBudget: queries.budgetCount > 0,
    totalBudget,
    totalBudgetSpent,
    categoryBudgets,
    spendingInsight,
    spendingTrend,
    categorySpendingBreakdown,
    momComparison,
    upcomingBills,
    financialHealth,
    businessSummary,
    recentTransactions,
  };
}
