import { and, eq, ilike, isNull } from "drizzle-orm";
import type { AuthDbTx } from "@/lib/db/auth-db";
import { isCategoryAccessible } from "@/lib/db/predicates";
import { accounts, categories, transactions } from "@/lib/db/schema";
import { computeBalanceAdjustment } from "@/lib/transactions/balance-math";

/** Reconciles an account balance and inserts its adjustment transaction in a single tx. */
export async function adjustAccountBalanceInTx(
  tx: AuthDbTx,
  userId: string,
  input: { accountId: string; newBalance: number; note?: string; today: string },
): Promise<{ adjusted: boolean; difference: number; newBalance: number }> {
  const [account] = await tx
    .select({ id: accounts.id, balance: accounts.balance })
    .from(accounts)
    .where(
      and(
        eq(accounts.id, input.accountId),
        eq(accounts.userId, userId),
        isNull(accounts.deletedAt),
      ),
    )
    .for("update");

  if (!account) {
    throw new Error("Account not found");
  }

  const adj = computeBalanceAdjustment(account.balance, input.newBalance);
  if (!adj.changed) {
    return { adjusted: false, difference: 0, newBalance: input.newBalance };
  }

  let [existingCat] = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(
      and(
        isCategoryAccessible(userId),
        eq(categories.type, adj.type),
        ilike(categories.name, "%Adjustment%"),
      ),
    )
    .limit(1);

  if (!existingCat) {
    const [createdCat] = await tx
      .insert(categories)
      .values({
        userId,
        name: "Balance Adjustment",
        icon: "SlidersHorizontal",
        color: "#64748B",
        type: adj.type,
        isDefault: false,
        sortOrder: 99,
      })
      .returning({ id: categories.id });
    existingCat = createdCat;
  }

  if (!existingCat) {
    const fallbackName = adj.type === "expense" ? "Other" : "Other Income";
    const [fallbackCat] = await tx
      .select({ id: categories.id })
      .from(categories)
      .where(
        and(
          isCategoryAccessible(userId),
          eq(categories.type, adj.type),
          ilike(categories.name, fallbackName),
        ),
      )
      .limit(1);
    existingCat = fallbackCat;
  }

  if (!existingCat) {
    throw new Error("Failed to resolve category for adjustment");
  }

  const adjustmentNote =
    input.note?.trim() ||
    `Balance adjustment (${adj.difference > 0 ? "+" : "-"}${adj.absAmountDecimal})`;

  await tx.insert(transactions).values({
    userId,
    accountId: account.id,
    categoryId: existingCat.id,
    type: adj.type,
    amount: adj.absAmountDecimal,
    note: adjustmentNote,
    transactionDate: input.today,
    isSettled: true,
  });

  await tx
    .update(accounts)
    .set({ balance: adj.targetBalanceDecimal })
    .where(
      and(
        eq(accounts.id, account.id),
        eq(accounts.userId, userId),
        isNull(accounts.deletedAt),
      ),
    );

  return {
    adjusted: true,
    difference: adj.difference,
    newBalance: input.newBalance,
  };
}
