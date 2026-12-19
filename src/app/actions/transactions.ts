"use server";

import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { createHash } from "node:crypto";
import type { FinancialHealthResult } from "@/lib/financial-health";
import { createTransactionSchema } from "@/lib/validations/transaction";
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
import { getJakartaMonthRange } from "@/lib/utils";
import { formatAccountDisplayName } from "@/lib/accounts/account-label";

function normalizeAccountLabel<T>(row: T): T {
  const rec = row as {
    accounts?:
      | { name?: string; deleted_at?: string | null }
      | Array<{ name?: string; deleted_at?: string | null }>
      | null;
  };
  const acc = rec.accounts;
  if (!acc) return row;
  const format = (a: { name?: string; deleted_at?: string | null }) =>
    a.name ? { ...a, name: formatAccountDisplayName(a.name, a.deleted_at) } : a;
  return {
    ...row,
    accounts: Array.isArray(acc) ? acc.map(format) : format(acc),
  };
}

export type { FinancialHealthResult };

/** Generate deterministic RFC-compliant UUID from string seed (e.g. for offline transfer idempotency) */
function toDeterministicUuid(input: string): string {
  const hash = createHash("sha256").update(input).digest("hex");
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    "4" + hash.slice(13, 16),
    ((parseInt(hash.slice(16, 18), 16) & 0x3f) | 0x80).toString(16) + hash.slice(18, 20),
    hash.slice(20, 32),
  ].join("-");
}

/** Sanitize user search for PostgREST ilike: escape % _ \ and limit length to prevent DoS */
function sanitizeSearch(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().slice(0, 50);
  if (!trimmed) return null;
  return trimmed.replace(/[%_\\]/g, "\\$&");
}

export async function getTransactions({
  page = 1,
  limit = 20,
  type,
  search,
  month,
  year,
}: {
  page?: number;
  limit?: number;
  type?: "income" | "expense";
  search?: string;
  month?: number;
  year?: number;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  let query = supabase
    .from("transactions")
    .select(
      `
      id, type, amount, note, transaction_date, is_settled, created_at,
      categories ( id, name, icon, color, scope ),
      accounts ( id, name, deleted_at )
    `,
      { count: "exact" },
    )
    .eq("user_id", user.id)
    .is("deleted_at", null)
    .order("transaction_date", { ascending: false })
    .order("created_at", { ascending: false })
    .range((page - 1) * limit, page * limit - 1);

  if (type) query = query.eq("type", type);
  const safeSearch = sanitizeSearch(search);
  if (safeSearch) query = query.ilike("note", `%${safeSearch}%`);
  if (month && year) {
    const { startDate, endDate } = getJakartaMonthRange(month, year);
    query = query
      .gte("transaction_date", startDate)
      .lte("transaction_date", endDate);
  }

  let { data, count, error } = await query;
  if (error && (error.message?.includes("is_settled") || error.message?.includes("scope") || error.code === "PGRST204" || error.code === "42703")) {
    let fallbackQuery = supabase
      .from("transactions")
      .select(
        `
        id, type, amount, note, transaction_date, created_at,
        categories ( id, name, icon, color ),
        accounts ( id, name )
      `,
        { count: "exact" },
      )
      .eq("user_id", user.id)
      .is("deleted_at", null)
      .order("transaction_date", { ascending: false })
      .order("created_at", { ascending: false })
      .range((page - 1) * limit, page * limit - 1);

    if (type) fallbackQuery = fallbackQuery.eq("type", type);
    if (safeSearch) fallbackQuery = fallbackQuery.ilike("note", `%${safeSearch}%`);
    if (month && year) {
      const { startDate, endDate } = getJakartaMonthRange(month, year);
      fallbackQuery = fallbackQuery
        .gte("transaction_date", startDate)
        .lte("transaction_date", endDate);
    }
    const fallbackResult = await fallbackQuery;
    if (!fallbackResult.error) {
      data = (fallbackResult.data ?? []).map((row) => {
        const cat = row.categories as Record<string, unknown> | Record<string, unknown>[] | null;
        return {
          ...row,
          is_settled: true,
          categories: Array.isArray(cat)
            ? cat.map((c) => ({ ...c, scope: "personal" }))
            : cat && typeof cat === "object"
            ? { ...cat, scope: "personal" }
            : null,
        };
      }) as typeof data;
      count = fallbackResult.count;
      error = null;
    }
  }
  if (error) throw error;

  return {
    transactions: (data ?? []).map(normalizeAccountLabel),
    total: count ?? 0,
    hasMore: (count ?? 0) > page * limit,
  };
}

export async function getMonthSummary(month: number, year: number) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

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
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  return withAuthDb(user.id, (tx) =>
    getMonthFinancialHealthInTx(tx, user.id, month, year),
  );
}

export async function getTransactionCounts(
  search?: string,
  month?: number,
  year?: number,
) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const buildQuery = (type: "income" | "expense") => {
    let q = supabase
      .from("transactions")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .is("deleted_at", null)
      .eq("type", type);
    const safeSearch = sanitizeSearch(search);
    if (safeSearch) q = q.ilike("note", `%${safeSearch}%`);
    if (month && year) {
      const { startDate, endDate } = getJakartaMonthRange(month, year);
      q = q.gte("transaction_date", startDate).lte("transaction_date", endDate);
    }
    return q;
  };

  const [{ count: incomeCount }, { count: expenseCount }] = await Promise.all([
    buildQuery("income"),
    buildQuery("expense"),
  ]);

  return {
    all: (incomeCount ?? 0) + (expenseCount ?? 0),
    income: incomeCount ?? 0,
    expense: expenseCount ?? 0,
  };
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

export async function getTransactionsForExport({
  month,
  year,
  type,
  search,
}: {
  month?: number;
  year?: number;
  type?: "income" | "expense";
  search?: string;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  let query = supabase
    .from("transactions")
    .select(
      `
      id, type, amount, note, transaction_date,
      categories ( name ),
      accounts ( name, deleted_at )
    `,
    )
    .eq("user_id", user.id)
    .is("deleted_at", null)
    .order("transaction_date", { ascending: false })
    .order("created_at", { ascending: false });

  if (type) query = query.eq("type", type);
  const safeSearch2 = sanitizeSearch(search);
  if (safeSearch2) query = query.ilike("note", `%${safeSearch2}%`);
  if (month && year) {
    const { startDate, endDate } = getJakartaMonthRange(month, year);
    query = query
      .gte("transaction_date", startDate)
      .lte("transaction_date", endDate);
  }

  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map(normalizeAccountLabel);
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
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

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
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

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
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const parsed = createTransactionSchema.safeParse(formData);
  if (!parsed.success)
    throw new Error(parsed.error.issues[0]?.message || "Invalid input");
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
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const { data, error } = await supabase
    .from("transactions")
    .select("id, type, amount, note, transaction_date, is_settled, category_id, account_id, accounts ( id, name, deleted_at )")
    .eq("id", id)
    .eq("user_id", user.id)
    .is("deleted_at", null)
    .single();

  if (error) throw error;
  return data;
}

export async function deleteTransaction(id: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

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
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  if (formData.from_account_id === formData.to_account_id) {
    throw new Error("Source and destination accounts must be different");
  }

  if (!Number.isFinite(formData.amount) || formData.amount <= 0) {
    throw new Error("Transfer amount must be greater than 0");
  }

  if (formData.note && formData.note.length > 200) {
    throw new Error("Note must be 200 characters or less");
  }

  const outId = formData.id ? toDeterministicUuid(`${formData.id}_out`) : undefined;
  const inId = formData.id ? toDeterministicUuid(`${formData.id}_in`) : undefined;

  await createTransferAtomic(supabase, {
    fromAccountId: formData.from_account_id,
    toAccountId: formData.to_account_id,
    amount: formData.amount,
    transactionDate: formData.transaction_date,
    note: formData.note,
    outTxId: outId,
    inTxId: inId,
  });

  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/accounts");
  revalidatePath("/budgets");

  return { success: true, id: formData.id };
}
