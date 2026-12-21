"use server";

import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import type { FinancialHealthResult } from "@/lib/financial-health";
import {
  createTransactionSchema,
  createTransferSchema,
} from "@/lib/validations/transaction";
import { withAuthDb } from "@/lib/db/auth-db";
import { getMonthFinancialHealthInTx } from "@/lib/db/health-analytics";
import { getMonthlyCashflowInTx } from "@/lib/db/monthly-summary";
import {
  createTransactionInTx,
  deleteTransactionInTx,
  settleTransactionInTx,
} from "@/lib/transactions/tx-writes";
import {
  createTransferAtomic,
  updateTransactionAtomic,
} from "@/lib/transactions/ledger-rpcs";
import { toDeterministicUuid } from "@/lib/transactions/query-helpers";
import {
  getTransactionByIdInClient,
  getTransactionCountsInClient,
  getTransactionsForExportInClient,
  getTransactionsInClient,
} from "@/lib/transactions/transaction-reads";
import { getJakartaMonthRange } from "@/lib/utils";

export type { FinancialHealthResult };

async function requireAuth() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  return { supabase, user };
}

export async function getTransactions(params: {
  page?: number;
  limit?: number;
  type?: "income" | "expense";
  search?: string;
  month?: number;
  year?: number;
}) {
  const { supabase, user } = await requireAuth();
  return getTransactionsInClient(supabase, user.id, params);
}

export async function getMonthSummary(month: number, year: number) {
  const { user } = await requireAuth();
  const { startDate, endDate } = getJakartaMonthRange(month, year);
  const summary = await withAuthDb(user.id, (tx) =>
    getMonthlyCashflowInTx(tx, user.id, startDate, endDate),
  );
  return {
    income: summary.effectiveIncome,
    expense: summary.personalExpense,
    net: summary.net,
  };
}

export async function getMonthFinancialHealth(month: number, year: number) {
  const { user } = await requireAuth();
  return withAuthDb(user.id, (tx) =>
    getMonthFinancialHealthInTx(tx, user.id, month, year),
  );
}

export async function getTransactionCounts(
  search?: string,
  month?: number,
  year?: number,
) {
  const { supabase, user } = await requireAuth();
  return getTransactionCountsInClient(supabase, user.id, search, month, year);
}

export async function getMonthOverview({
  month,
  year,
  search,
}: {
  month: number;
  year: number;
  search?: string;
}) {
  const [summary, health, counts] = await Promise.all([
    getMonthSummary(month, year),
    getMonthFinancialHealth(month, year),
    getTransactionCounts(search, month, year),
  ]);
  return { summary, health, counts };
}

export async function getTransactionsForExport(params: {
  month?: number;
  year?: number;
  type?: "income" | "expense";
  search?: string;
}) {
  const { supabase, user } = await requireAuth();
  return getTransactionsForExportInClient(supabase, user.id, params);
}

export async function createTransaction(formData: {
  id?: string;
  type: "income" | "expense";
  amount: number;
  category_id: string;
  account_id: string;
  transaction_date: string;
  note?: string;
  is_settled?: boolean;
}) {
  const { user } = await requireAuth();
  const parsed = createTransactionSchema.safeParse(formData);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message || "Invalid input");
  }
  const result = await withAuthDb(user.id, (tx) =>
    createTransactionInTx(tx, user.id, parsed.data),
  );
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/accounts");
  return result;
}

export async function settleTransaction(id: string) {
  const { user } = await requireAuth();
  const result = await withAuthDb(user.id, (tx) =>
    settleTransactionInTx(tx, user.id, id),
  );
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/accounts");
  return result;
}

export async function updateTransaction(
  id: string,
  formData: {
    type: "income" | "expense";
    amount: number;
    category_id: string;
    account_id: string;
    transaction_date: string;
    note?: string;
    is_settled?: boolean;
  },
) {
  const { supabase } = await requireAuth();
  const parsed = createTransactionSchema.safeParse(formData);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message || "Invalid input");
  }
  const valid = parsed.data;
  await updateTransactionAtomic(supabase, {
    transactionId: id,
    type: valid.type,
    amount: valid.amount,
    categoryId: valid.category_id,
    accountId: valid.account_id,
    transactionDate: valid.transaction_date,
    note: valid.note,
    isSettled: valid.is_settled,
  });
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/accounts");
}

export async function getTransactionById(id: string) {
  const { supabase, user } = await requireAuth();
  return getTransactionByIdInClient(supabase, user.id, id);
}

export async function deleteTransaction(id: string) {
  const { user } = await requireAuth();
  await withAuthDb(user.id, (tx) => deleteTransactionInTx(tx, user.id, id));
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/accounts");
}

export async function createTransfer(formData: {
  id?: string;
  from_account_id: string;
  to_account_id: string;
  amount: number;
  transaction_date: string;
  note?: string;
}) {
  const { supabase } = await requireAuth();
  const parsed = createTransferSchema.safeParse(formData);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message || "Invalid transfer input");
  }
  const valid = parsed.data;
  await createTransferAtomic(supabase, {
    fromAccountId: valid.from_account_id,
    toAccountId: valid.to_account_id,
    amount: valid.amount,
    transactionDate: valid.transaction_date,
    note: valid.note,
    outTxId: valid.id ? toDeterministicUuid(`${valid.id}_out`) : undefined,
    inTxId: valid.id ? toDeterministicUuid(`${valid.id}_in`) : undefined,
  });
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/accounts");
  revalidatePath("/budgets");
  return { success: true, id: valid.id };
}
