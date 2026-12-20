"use server";

import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import {
  adjustBalanceSchema,
  createAccountSchema,
  reorderAccountsSchema,
  updateAccountSchema,
} from "@/lib/validations/account";
import { withAuthDb } from "@/lib/db/auth-db";
import { adjustAccountBalanceInTx } from "@/lib/accounts/adjust-balance-tx";
import { deleteAccountInTx } from "@/lib/accounts/delete-account-tx";
import { getJakartaToday } from "@/lib/utils";

export async function getAccounts() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const { data, error } = await supabase
    .from("accounts")
    .select("*")
    .eq("user_id", user.id)
    .is("deleted_at", null)
    .order("sort_order", { ascending: true });

  if (error) throw error;
  return data ?? [];
}

export async function createAccount(formData: {
  name: string;
  type: "cash" | "bank" | "e-wallet";
  icon?: string;
  balance?: number;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const parsed = createAccountSchema.safeParse(formData);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message || "Invalid account input");
  }

  const { error } = await supabase.from("accounts").insert({
    user_id: user.id,
    name: parsed.data.name,
    type: parsed.data.type,
    icon: parsed.data.icon || "wallet",
    balance: parsed.data.balance ?? 0,
  });

  if (error) throw error;
  revalidatePath("/accounts");
  revalidatePath("/");
}

export async function updateAccount(
  id: string,
  formData: {
    name: string;
    type: "cash" | "bank" | "e-wallet";
  },
) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const parsed = updateAccountSchema.safeParse(formData);
  if (!parsed.success)
    throw new Error(parsed.error.issues[0]?.message || "Invalid account input");

  const { error } = await supabase
    .from("accounts")
    .update({ name: parsed.data.name, type: parsed.data.type })
    .eq("id", id)
    .eq("user_id", user.id)
    .is("deleted_at", null);

  if (error) throw error;
  revalidatePath("/accounts");
  revalidatePath("/");
}

export async function deleteAccount(id: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const result = await withAuthDb(user.id, (tx) =>
    deleteAccountInTx(tx, user.id, id),
  );

  revalidatePath("/accounts");
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/recurring");
  return result;
}

export async function reorderAccounts(orderedIds: string[]) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const parsed = reorderAccountsSchema.safeParse(orderedIds);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message || "Invalid account ID");
  }

  const updates = parsed.data.map((id, index) =>
    supabase
      .from("accounts")
      .update({ sort_order: index })
      .eq("id", id)
      .eq("user_id", user.id)
      .is("deleted_at", null),
  );

  const results = await Promise.all(updates);
  const firstError = results.find((r) => r.error)?.error;
  if (firstError) throw firstError;

  revalidatePath("/accounts");
  revalidatePath("/");
}

export async function adjustAccountBalance(
  accountId: string,
  newBalance: number,
  note?: string,
) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const parsed = adjustBalanceSchema.safeParse({ accountId, newBalance, note });
  if (!parsed.success) {
    throw new Error(
      parsed.error.issues[0]?.message || "Please enter a valid balance",
    );
  }
  const valid = parsed.data;

  const result = await withAuthDb(user.id, (tx) =>
    adjustAccountBalanceInTx(tx, user.id, {
      accountId: valid.accountId,
      newBalance: valid.newBalance,
      note: valid.note,
      today: getJakartaToday(),
    }),
  );

  if (result.adjusted) {
    revalidatePath("/accounts");
    revalidatePath("/transactions");
    revalidatePath("/");
  }

  return result;
}
