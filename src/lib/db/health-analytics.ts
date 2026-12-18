import { and, eq, gte, isNull, lte } from "drizzle-orm";
import type { AuthDbTx } from "./auth-db";
import { getMonthlyCashflowInTx } from "./monthly-summary";
import { accounts, budgets, recurringBills } from "./schema";
import { calculateFinancialHealth } from "@/lib/financial-health";
import { getJakartaMonthRange, getJakartaToday, sumAmounts } from "@/lib/utils";

/** Computes monthly financial health inside an authenticated Drizzle transaction. */
export async function getMonthFinancialHealthInTx(
  tx: AuthDbTx,
  userId: string,
  month: number,
  year: number,
) {
  const { startDate, endDate } = getJakartaMonthRange(month, year);
  const summary = await getMonthlyCashflowInTx(tx, userId, startDate, endDate);

  const accountRows = await tx
    .select({ balance: accounts.balance })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), isNull(accounts.deletedAt)));
  const totalBalance = sumAmounts(accountRows.map((a) => a.balance));

  const budgetRows = await tx
    .select({ amount: budgets.amount })
    .from(budgets)
    .where(
      and(
        eq(budgets.userId, userId),
        isNull(budgets.deletedAt),
        lte(budgets.startDate, endDate),
        gte(budgets.endDate, startDate),
      ),
    );
  const totalBudget = sumAmounts(budgetRows.map((b) => b.amount));

  const todayStr = getJakartaToday();
  const billRows = await tx
    .select({ nextDueDate: recurringBills.nextDueDate })
    .from(recurringBills)
    .where(
      and(
        eq(recurringBills.userId, userId),
        isNull(recurringBills.deletedAt),
        eq(recurringBills.isActive, true),
      ),
    );
  const hasOverdueBills = billRows.some((b) => b.nextDueDate < todayStr);

  return calculateFinancialHealth({
    income: summary.effectiveIncome,
    expense: summary.personalExpense,
    totalBalance,
    totalBudget,
    totalBudgetSpent: summary.personalExpense,
    hasOverdueBills,
    month,
    year,
  });
}
