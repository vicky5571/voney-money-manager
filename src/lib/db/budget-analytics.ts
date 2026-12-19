import { and, asc, desc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import type { AuthDbTx } from "./auth-db";
import { buildBudgetChartSeries } from "./budget-mappers";
import { notTransferSql } from "./predicates";
import { accounts, budgets, categories, transactions } from "./schema";
import { fromCents, getJakartaToday, sumAmounts, toCents } from "@/lib/utils";
import { formatAccountDisplayName } from "@/lib/accounts/account-label";
import type {
  BudgetDetailResult,
  BudgetQueryResult,
  BudgetTransactionItem,
} from "@/app/actions/budgets";

/** Queries overlapping active budgets with SQL-aggregated expense totals inside an authenticated transaction. */
export async function getBudgetsInTx(
  tx: AuthDbTx,
  userId: string,
  firstOfMonth: string,
  lastOfMonth: string,
): Promise<BudgetQueryResult[]> {
  const rows = await tx
    .select({
      id: budgets.id,
      amount: budgets.amount,
      startDate: budgets.startDate,
      endDate: budgets.endDate,
      month: budgets.month,
      year: budgets.year,
      catId: categories.id,
      catName: categories.name,
      catIcon: categories.icon,
      catColor: categories.color,
      spent: sql<string>`COALESCE(SUM(${transactions.amount}), 0)::text`,
    })
    .from(budgets)
    .leftJoin(categories, eq(budgets.categoryId, categories.id))
    .leftJoin(
      transactions,
      and(
        eq(transactions.userId, userId),
        eq(transactions.categoryId, budgets.categoryId),
        eq(transactions.type, "expense"),
        isNull(transactions.deletedAt),
        gte(transactions.transactionDate, budgets.startDate),
        lte(transactions.transactionDate, budgets.endDate),
        notTransferSql,
      ),
    )
    .where(
      and(
        eq(budgets.userId, userId),
        isNull(budgets.deletedAt),
        lte(budgets.startDate, lastOfMonth),
        gte(budgets.endDate, firstOfMonth),
      ),
    )
    .groupBy(
      budgets.id,
      budgets.amount,
      budgets.startDate,
      budgets.endDate,
      budgets.month,
      budgets.year,
      categories.id,
      categories.name,
      categories.icon,
      categories.color,
    )
    .orderBy(asc(budgets.startDate));

  return rows.map((row) => ({
    id: row.id,
    amount: Number(fromCents(toCents(row.amount))),
    startDate: row.startDate,
    endDate: row.endDate,
    month: row.month,
    year: row.year,
    category: row.catId
      ? {
          id: row.catId,
          name: row.catName ?? "Category",
          icon: row.catIcon ?? "Package",
          color: row.catColor ?? "#10B981",
        }
      : null,
    spent: Number(fromCents(toCents(row.spent))),
  }));
}

/** Fetches full budget detail, daily burn-rate chart series, and category transactions inside an authenticated transaction. */
export async function getBudgetDetailInTx(
  tx: AuthDbTx,
  userId: string,
  id: string,
): Promise<BudgetDetailResult> {
  const [budgetRow] = await tx
    .select({
      id: budgets.id,
      amount: budgets.amount,
      startDate: budgets.startDate,
      endDate: budgets.endDate,
      month: budgets.month,
      year: budgets.year,
      categoryId: budgets.categoryId,
      catName: categories.name,
      catIcon: categories.icon,
      catColor: categories.color,
    })
    .from(budgets)
    .leftJoin(categories, eq(budgets.categoryId, categories.id))
    .where(
      and(
        eq(budgets.id, id),
        eq(budgets.userId, userId),
        isNull(budgets.deletedAt),
      ),
    )
    .limit(1);

  if (!budgetRow) {
    throw new Error("Budget not found");
  }

  const category = budgetRow.catName
    ? {
        id: budgetRow.categoryId,
        name: budgetRow.catName,
        icon: budgetRow.catIcon ?? "Package",
        color: budgetRow.catColor ?? "#6B7280",
      }
    : null;

  const rawTxns = await tx
    .select({
      id: transactions.id,
      type: transactions.type,
      amount: transactions.amount,
      note: transactions.note,
      transactionDate: transactions.transactionDate,
      accountName: accounts.name,
      accountDeletedAt: accounts.deletedAt,
    })
    .from(transactions)
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .where(
      and(
        eq(transactions.userId, userId),
        isNull(transactions.deletedAt),
        eq(transactions.categoryId, budgetRow.categoryId),
        eq(transactions.type, "expense"),
        gte(transactions.transactionDate, budgetRow.startDate),
        lte(transactions.transactionDate, budgetRow.endDate),
        notTransferSql,
      ),
    )
    .orderBy(desc(transactions.transactionDate));

  const txItems: BudgetTransactionItem[] = rawTxns.map((t) => ({
    id: t.id,
    type: t.type as "income" | "expense",
    amount: Number(fromCents(toCents(t.amount))),
    note: t.note,
    transaction_date: t.transactionDate,
    categoryName: category?.name ?? "Category",
    categoryIcon: category?.icon ?? "Package",
    categoryColor: category?.color ?? "#6B7280",
    accountName: t.accountName
      ? formatAccountDisplayName(t.accountName, t.accountDeletedAt)
      : undefined,
  }));

  const totalSpent = sumAmounts(txItems.map((t) => t.amount));
  const budgetAmount = Number(fromCents(toCents(budgetRow.amount)));
  const remaining = Number(
    fromCents(toCents(budgetAmount) - toCents(totalSpent)),
  );
  const percentage =
    budgetAmount > 0 ? (totalSpent / budgetAmount) * 100 : 100;

  const spentByDate: Record<string, number> = {};
  for (const t of txItems) {
    spentByDate[t.transaction_date] = sumAmounts([
      spentByDate[t.transaction_date] ?? 0,
      t.amount,
    ]);
  }

  const series = buildBudgetChartSeries({
    budgetAmount,
    startDate: budgetRow.startDate,
    endDate: budgetRow.endDate,
    todayStr: getJakartaToday(),
    spentByDate,
  });

  return {
    id: budgetRow.id,
    amount: budgetAmount,
    startDate: budgetRow.startDate,
    endDate: budgetRow.endDate,
    month: budgetRow.month,
    year: budgetRow.year,
    category,
    spent: totalSpent,
    remaining,
    percentage,
    ...series,
    transactions: txItems,
  };
}
