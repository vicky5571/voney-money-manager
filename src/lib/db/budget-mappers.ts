import {
  addDaysToDateString,
  diffCalendarDays,
  formatCalendarDate,
  fromCents,
  toCents,
} from "@/lib/utils";
import type { BudgetChartDataPoint } from "@/app/actions/budgets";
import type { CategoryBudgetStatus } from "@/app/actions/dashboard";

/** Sums budget limits and spending via integer cents and computes over/near flags. */
export function mapDashboardBudgets(
  rows: Array<{
    id: string;
    amount: string;
    spent: string;
    categoryName: string | null;
    categoryIcon: string | null;
    categoryColor: string | null;
  }>,
): {
  totalBudget: number;
  totalBudgetSpent: number;
  categoryBudgets: CategoryBudgetStatus[];
} {
  let totalBudgetCents = 0;
  let totalSpentCents = 0;
  const categoryBudgets: CategoryBudgetStatus[] = [];

  for (const row of rows) {
    const budgetCents = toCents(row.amount);
    const spentCents = toCents(row.spent);
    totalBudgetCents += budgetCents;
    totalSpentCents += spentCents;

    const budgetAmount = Number(fromCents(budgetCents));
    const spentAmount = Number(fromCents(spentCents));
    const percentage =
      budgetCents > 0 ? Math.round((spentCents / budgetCents) * 100) : 0;
    const isOver = spentCents > budgetCents;
    const isNear = percentage >= 85 && !isOver;

    categoryBudgets.push({
      id: row.id,
      categoryName: row.categoryName || "Category",
      categoryIcon: row.categoryIcon || "Package",
      categoryColor: row.categoryColor || "#10B981",
      budgetAmount,
      spentAmount,
      percentage,
      isOver,
      isNear,
    });
  }

  return {
    totalBudget: Number(fromCents(totalBudgetCents)),
    totalBudgetSpent: Number(fromCents(totalSpentCents)),
    categoryBudgets,
  };
}

/** Builds recommended, cumulative actual, and projected budget burn series in Asia/Jakarta calendar dates. */
export function buildBudgetChartSeries(params: {
  budgetAmount: number;
  startDate: string;
  endDate: string;
  todayStr: string;
  spentByDate: Record<string, number>;
}): {
  totalDays: number;
  daysElapsed: number;
  daysRemaining: number;
  dailySafeSpend: number;
  chartData: BudgetChartDataPoint[];
} {
  const { budgetAmount, startDate, endDate, todayStr, spentByDate } = params;
  const dateList: string[] = [];
  let cursor = startDate;
  while (cursor <= endDate && dateList.length < 3660) {
    dateList.push(cursor);
    cursor = addDaysToDateString(cursor, 1);
  }

  const totalDays = Math.max(1, dateList.length);
  const totalSpentCents = Object.values(spentByDate).reduce(
    (sum, v) => sum + toCents(v),
    0,
  );
  const remaining = Number(fromCents(toCents(budgetAmount) - totalSpentCents));

  let todayIndex = dateList.indexOf(todayStr);
  if (todayIndex === -1) {
    todayIndex = todayStr < dateList[0] ? -1 : dateList.length - 1;
  }

  const daysElapsed = Math.min(totalDays, Math.max(1, todayIndex + 1));
  const daysRemaining = Math.max(0, diffCalendarDays(todayStr, endDate));
  const dailySafeSpend =
    daysRemaining > 0 ? Math.max(0, Math.round(remaining / daysRemaining)) : 0;

  let spentUpToToday = 0;
  for (let i = 0; i <= Math.min(todayIndex, dateList.length - 1); i++) {
    if (i >= 0) {
      spentUpToToday += spentByDate[dateList[i]] || 0;
    }
  }

  const currentDailyRate = daysElapsed > 0 ? spentUpToToday / daysElapsed : 0;
  let runningActual = 0;
  const chartData: BudgetChartDataPoint[] = [];

  for (let i = 0; i < dateList.length; i++) {
    const dStr = dateList[i];
    const dayNum = i + 1;
    const label = formatCalendarDate(dStr, { month: "short", day: "numeric" });
    const recommended = Math.round((budgetAmount / totalDays) * dayNum);

    let actual: number | null = null;
    if (i <= todayIndex) {
      runningActual += spentByDate[dStr] || 0;
      actual = runningActual;
    }

    let projected: number | null = null;
    if (todayIndex === -1) {
      projected = Math.round((budgetAmount / totalDays) * dayNum);
    } else if (i === todayIndex) {
      projected = actual;
    } else if (i > todayIndex) {
      const daysAhead = i - todayIndex;
      projected = Math.round(spentUpToToday + currentDailyRate * daysAhead);
    }

    chartData.push({ date: label, rawDate: dStr, recommended, actual, projected });
  }

  return { totalDays, daysElapsed, daysRemaining, dailySafeSpend, chartData };
}
