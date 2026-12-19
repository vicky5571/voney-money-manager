"use server";

import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { createBudgetSchema } from "@/lib/validations/budget";
import { withAuthDb } from "@/lib/db/auth-db";
import {
  getBudgetDetailInTx,
  getBudgetsInTx,
} from "@/lib/db/budget-analytics";
import {
  getJakartaDateParts,
  getJakartaMonthRange,
  parseCalendarDateParts,
} from "@/lib/utils";

export interface BudgetCategory {
  id: string;
  name: string;
  icon: string;
  color: string;
}

export interface BudgetQueryResult {
  id: string;
  amount: number;
  startDate: string;
  endDate: string;
  month?: number | null;
  year?: number | null;
  category: BudgetCategory | null;
  spent: number;
}

export interface BudgetChartDataPoint {
  date: string;
  rawDate: string;
  recommended: number;
  actual: number | null;
  projected: number | null;
}

export interface BudgetTransactionItem {
  id: string;
  type: "income" | "expense";
  amount: number;
  note: string | null;
  transaction_date: string;
  categoryName: string;
  categoryIcon: string;
  categoryColor: string;
  accountName?: string;
}

export interface BudgetDetailResult {
  id: string;
  amount: number;
  startDate: string;
  endDate: string;
  month?: number | null;
  year?: number | null;
  category: BudgetCategory | null;
  spent: number;
  remaining: number;
  percentage: number;
  totalDays: number;
  daysElapsed: number;
  daysRemaining: number;
  dailySafeSpend: number;
  chartData: BudgetChartDataPoint[];
  transactions: BudgetTransactionItem[];
}

export async function getBudgets(
  month?: number,
  year?: number,
): Promise<BudgetQueryResult[]> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const { startDate: firstOfMonth, endDate: lastOfMonth } =
    getJakartaMonthRange(month, year);
  return withAuthDb(user.id, (tx) =>
    getBudgetsInTx(tx, user.id, firstOfMonth, lastOfMonth),
  );
}

export async function getBudgetDetail(id: string): Promise<BudgetDetailResult> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  return withAuthDb(user.id, (tx) => getBudgetDetailInTx(tx, user.id, id));
}

export async function createBudget(formData: {
  category_id: string;
  amount: number;
  startDate: string;
  endDate: string;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const parsed = createBudgetSchema.safeParse(formData);
  if (!parsed.success)
    throw new Error(parsed.error.issues[0]?.message || "Invalid budget input");
  const valid = parsed.data;

  // IDOR: verify category belongs to user or is default
  const { data: cat, error: catErr } = await supabase
    .from("categories")
    .select("id, user_id, is_default")
    .eq("id", valid.category_id)
    .single();
  if (catErr || !cat) throw new Error("Category not found");
  const catRow = cat as unknown as {
    user_id: string | null;
    is_default: boolean;
  };
  if (
    catRow.user_id !== null &&
    catRow.user_id !== user.id &&
    !catRow.is_default
  )
    throw new Error("Category access denied");

  const startParts = parseCalendarDateParts(valid.startDate);
  const fallbackParts = getJakartaDateParts();
  const month = startParts?.month ?? fallbackParts.month;
  const year = startParts?.year ?? fallbackParts.year;

  const { error } = await supabase.from("budgets").insert({
    user_id: user.id,
    category_id: valid.category_id,
    amount: valid.amount,
    start_date: valid.startDate,
    end_date: valid.endDate,
    month,
    year,
  });

  if (error) throw error;
  revalidatePath("/budgets");
  revalidatePath("/");
}

export async function updateBudget(
  id: string,
  formData: {
    category_id: string;
    amount: number;
    startDate: string;
    endDate: string;
  },
) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const parsed = createBudgetSchema.safeParse(formData);
  if (!parsed.success)
    throw new Error(parsed.error.issues[0]?.message || "Invalid budget input");
  const valid = parsed.data;

  const { data: cat, error: catErr } = await supabase
    .from("categories")
    .select("id, user_id, is_default")
    .eq("id", valid.category_id)
    .single();
  if (catErr || !cat) throw new Error("Category not found");
  const catRow = cat as unknown as {
    user_id: string | null;
    is_default: boolean;
  };
  if (
    catRow.user_id !== null &&
    catRow.user_id !== user.id &&
    !catRow.is_default
  )
    throw new Error("Category access denied");

  const startParts = parseCalendarDateParts(valid.startDate);
  const fallbackParts = getJakartaDateParts();
  const month = startParts?.month ?? fallbackParts.month;
  const year = startParts?.year ?? fallbackParts.year;

  const { error } = await supabase
    .from("budgets")
    .update({
      category_id: valid.category_id,
      amount: valid.amount,
      start_date: valid.startDate,
      end_date: valid.endDate,
      month,
      year,
    })
    .eq("id", id)
    .eq("user_id", user.id)
    .is("deleted_at", null);

  if (error) throw error;
  revalidatePath("/budgets");
  revalidatePath(`/budgets/${id}`);
  revalidatePath("/");
}

export async function deleteBudget(id: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const { error } = await supabase
    .from("budgets")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id)
    .eq("user_id", user.id)
    .is("deleted_at", null);

  if (error) throw error;
  revalidatePath("/budgets");
  revalidatePath("/");
}
