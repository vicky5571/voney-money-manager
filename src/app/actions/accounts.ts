"use server";

import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import {
  createAccountSchema,
  updateAccountSchema,
} from "@/lib/validations/account";
import { withAuthDb } from "@/lib/db/auth-db";
import { adjustAccountBalanceInTx } from "@/lib/accounts/adjust-balance-tx";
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

  const parsed = createAccountSchema.safeParse({
    name: formData.name,
    type: formData.type,
    icon: formData.icon,
  });
  if (!parsed.success)
    throw new Error(parsed.error.issues[0]?.message || "Invalid account input");
  if (
    formData.balance !== undefined &&
    (!Number.isFinite(formData.balance) ||
      formData.balance < 0 ||
      formData.balance > 1e12)
  ) {
    throw new Error("Invalid balance");
  }

  const { error } = await supabase.from("accounts").insert({
    user_id: user.id,
    name: parsed.data.name,
    type: parsed.data.type,
    icon: parsed.data.icon || "wallet",
    balance: formData.balance ?? 0,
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
    .eq("user_id", user.id);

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

  // Check if this is the last account
  const { data: accounts } = await supabase
    .from("accounts")
    .select("id")
    .eq("user_id", user.id)
    .is("deleted_at", null);

  if (accounts && accounts.length <= 1) {
    throw new Error("You must have at least one account");
  }

  // Delete all transactions in this account first
  await supabase
    .from("transactions")
    .delete()
    .eq("account_id", id)
    .eq("user_id", user.id);

  const { error } = await supabase
    .from("accounts")
    .delete()
    .eq("id", id)
    .eq("user_id", user.id);

  if (error) throw error;
  revalidatePath("/accounts");
  revalidatePath("/");
  revalidatePath("/transactions");
}

export async function reorderAccounts(orderedIds: string[]) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const updates = orderedIds.map((id, index) =>
    supabase
      .from("accounts")
      .update({ sort_order: index })
      .eq("id", id)
      .eq("user_id", user.id),
  );

  await Promise.all(updates);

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

  if (!Number.isFinite(newBalance) || newBalance < 0 || newBalance > 1e12) {
    throw new Error("Please enter a valid balance");
  }

  const result = await withAuthDb(user.id, (tx) =>
    adjustAccountBalanceInTx(tx, user.id, {
      accountId,
      newBalance,
      note,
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
