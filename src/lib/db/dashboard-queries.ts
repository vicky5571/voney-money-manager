import { and, asc, desc, eq, gte, isNull, lte, sql } from "drizzle-orm";
import type { AuthDbTx } from "./auth-db";
import { notTransferSql } from "./predicates";
import {
  accounts,
  budgets,
  categories,
  recurringBills,
  transactions,
} from "./schema";

function personalExpenseWhere(userId: string, startDate: string, endDate: string) {
  return and(
    eq(transactions.userId, userId),
    isNull(transactions.deletedAt),
    eq(transactions.type, "expense"),
    gte(transactions.transactionDate, startDate),
    lte(transactions.transactionDate, endDate),
    sql`COALESCE(${categories.scope}, 'personal') <> 'business'`,
    notTransferSql,
  );
}

/** Fetches the SQL-aggregated read sets required to build the dashboard payload. */
export async function fetchDashboardQueries(
  tx: AuthDbTx,
  userId: string,
  bounds: {
    firstOfMonth: string;
    lastOfMonth: string;
    today: string;
    trendStartDate: string;
    firstOfPrevMonth: string;
    lastOfPrevMonth: string;
  },
) {
  const {
    firstOfMonth,
    lastOfMonth,
    today,
    trendStartDate,
    firstOfPrevMonth,
    lastOfPrevMonth,
  } = bounds;

  const accountRows = await tx
    .select({
      id: accounts.id,
      name: accounts.name,
      type: accounts.type,
      icon: accounts.icon,
      balance: accounts.balance,
    })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), isNull(accounts.deletedAt)))
    .orderBy(asc(accounts.createdAt));

  const [txCountRow] = await tx
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(transactions)
    .where(and(eq(transactions.userId, userId), isNull(transactions.deletedAt)));

  const [budgetCountRow] = await tx
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(budgets)
    .where(and(eq(budgets.userId, userId), isNull(budgets.deletedAt)));

  const trendRows = await tx
    .select({
      transactionDate: transactions.transactionDate,
      total: sql<string>`COALESCE(SUM(${transactions.amount}), 0)::text`,
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .where(personalExpenseWhere(userId, trendStartDate, today))
    .groupBy(transactions.transactionDate);

  const [prevExpenseRow] = await tx
    .select({
      total: sql<string>`COALESCE(SUM(${transactions.amount}), 0)::text`,
    })
    .from(transactions)
    .innerJoin(categories, eq(transactions.categoryId, categories.id))
    .where(personalExpenseWhere(userId, firstOfPrevMonth, lastOfPrevMonth));

  const budgetRows = await tx
    .select({
      id: budgets.id,
      amount: budgets.amount,
      categoryName: categories.name,
      categoryIcon: categories.icon,
      categoryColor: categories.color,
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
      categories.name,
      categories.icon,
      categories.color,
    );

  const upcomingBillsRows = await tx
    .select({
      id: recurringBills.id,
      name: recurringBills.name,
      amount: recurringBills.amount,
      frequency: recurringBills.frequency,
      nextDueDate: recurringBills.nextDueDate,
      catId: categories.id,
      catName: categories.name,
      catIcon: categories.icon,
      catColor: categories.color,
      accId: accounts.id,
      accName: accounts.name,
    })
    .from(recurringBills)
    .leftJoin(categories, eq(recurringBills.categoryId, categories.id))
    .leftJoin(accounts, eq(recurringBills.accountId, accounts.id))
    .where(
      and(
        eq(recurringBills.userId, userId),
        isNull(recurringBills.deletedAt),
        eq(recurringBills.isActive, true),
      ),
    )
    .orderBy(asc(recurringBills.nextDueDate))
    .limit(3);

  const recentTxRows = await tx
    .select({
      id: transactions.id,
      type: transactions.type,
      amount: transactions.amount,
      note: transactions.note,
      transactionDate: transactions.transactionDate,
      isSettled: transactions.isSettled,
      catId: categories.id,
      catName: categories.name,
      catIcon: categories.icon,
      catColor: categories.color,
      catScope: categories.scope,
      accId: accounts.id,
      accName: accounts.name,
      accDeletedAt: accounts.deletedAt,
    })
    .from(transactions)
    .leftJoin(categories, eq(transactions.categoryId, categories.id))
    .leftJoin(accounts, eq(transactions.accountId, accounts.id))
    .where(and(eq(transactions.userId, userId), isNull(transactions.deletedAt)))
    .orderBy(desc(transactions.transactionDate), desc(transactions.createdAt))
    .limit(5);

  return {
    accountRows,
    txCount: txCountRow?.count ?? 0,
    budgetCount: budgetCountRow?.count ?? 0,
    trendRows,
    prevExpenseTotal: prevExpenseRow?.total ?? "0",
    budgetRows,
    upcomingBillsRows,
    recentTxRows,
  };
}
