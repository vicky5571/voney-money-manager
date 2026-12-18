import { and, eq, isNull, sql } from "drizzle-orm";
import type { AuthDbTx } from "@/lib/db/auth-db";
import { isCategoryAccessible } from "@/lib/db/predicates";
import { accounts, categories, transactions } from "@/lib/db/schema";
import { fromCents, toCents } from "@/lib/utils";
import type { CreateTransactionInput } from "@/lib/validations/transaction";
import { computeSignedBalanceDelta } from "./balance-math";

/** Inserts a transaction (idempotently when `valid.id` is provided) and updates balance in one tx. */
export async function createTransactionInTx(
  tx: AuthDbTx,
  userId: string,
  valid: CreateTransactionInput,
): Promise<{ success: true; id: string }> {
  const isSettled = valid.is_settled ?? true;

  const accountQuery = tx
    .select({ id: accounts.id })
    .from(accounts)
    .where(
      and(
        eq(accounts.id, valid.account_id),
        eq(accounts.userId, userId),
        isNull(accounts.deletedAt),
      ),
    );
  const [account] = isSettled ? await accountQuery.for("update") : await accountQuery;

  if (!account) {
    throw new Error("Account not found or access denied");
  }

  const [category] = await tx
    .select({ id: categories.id })
    .from(categories)
    .where(and(eq(categories.id, valid.category_id), isCategoryAccessible(userId)))
    .limit(1);

  if (!category) {
    throw new Error("Category not found or access denied");
  }

  const amountDecimal = fromCents(toCents(valid.amount));
  const insertValues = {
    ...(valid.id ? { id: valid.id } : {}),
    userId,
    type: valid.type,
    amount: amountDecimal,
    categoryId: valid.category_id,
    accountId: valid.account_id,
    transactionDate: valid.transaction_date,
    note: valid.note || null,
    isSettled,
  };

  let insertedId: string | undefined;

  if (valid.id) {
    const inserted = await tx
      .insert(transactions)
      .values(insertValues)
      .onConflictDoNothing({ target: transactions.id })
      .returning({ id: transactions.id });

    if (inserted.length === 0) {
      const [existing] = await tx
        .select({ id: transactions.id })
        .from(transactions)
        .where(and(eq(transactions.id, valid.id), eq(transactions.userId, userId)))
        .limit(1);

      if (!existing) {
        throw new Error("Transaction ID conflict or access denied");
      }
      return { success: true, id: existing.id };
    }
    insertedId = inserted[0].id;
  } else {
    const [inserted] = await tx
      .insert(transactions)
      .values(insertValues)
      .returning({ id: transactions.id });
    insertedId = inserted?.id;
  }

  if (!insertedId) {
    throw new Error("Failed to create transaction");
  }

  if (isSettled) {
    const delta = computeSignedBalanceDelta(valid.type, amountDecimal);
    const updated = await tx
      .update(accounts)
      .set({ balance: sql`${accounts.balance} + ${delta}::numeric` })
      .where(
        and(
          eq(accounts.id, valid.account_id),
          eq(accounts.userId, userId),
          isNull(accounts.deletedAt),
        ),
      )
      .returning({ id: accounts.id });

    if (updated.length === 0) {
      throw new Error("Account not found or access denied");
    }
  }

  return { success: true, id: insertedId };
}

/** Settles an unsettled transaction and applies its signed balance delta in one tx. */
export async function settleTransactionInTx(
  tx: AuthDbTx,
  userId: string,
  id: string,
): Promise<{ success: true }> {
  const [transaction] = await tx
    .select({
      id: transactions.id,
      type: transactions.type,
      amount: transactions.amount,
      accountId: transactions.accountId,
      isSettled: transactions.isSettled,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.id, id),
        eq(transactions.userId, userId),
        isNull(transactions.deletedAt),
      ),
    )
    .for("update");

  if (!transaction) {
    throw new Error("Transaction not found");
  }
  if (transaction.isSettled) {
    return { success: true };
  }

  await tx
    .update(transactions)
    .set({ isSettled: true, updatedAt: new Date() })
    .where(and(eq(transactions.id, id), eq(transactions.userId, userId)));

  const delta = computeSignedBalanceDelta(
    transaction.type as "income" | "expense",
    transaction.amount,
  );
  const updated = await tx
    .update(accounts)
    .set({ balance: sql`${accounts.balance} + ${delta}::numeric` })
    .where(
      and(
        eq(accounts.id, transaction.accountId),
        eq(accounts.userId, userId),
        isNull(accounts.deletedAt),
      ),
    )
    .returning({ id: accounts.id });

  if (updated.length === 0) {
    throw new Error("Account not found or access denied");
  }

  return { success: true };
}

/** Soft-deletes a transaction and reverses its balance delta if settled in one tx. */
export async function deleteTransactionInTx(
  tx: AuthDbTx,
  userId: string,
  id: string,
): Promise<{ deleted: boolean }> {
  const [transaction] = await tx
    .select({
      type: transactions.type,
      amount: transactions.amount,
      accountId: transactions.accountId,
      isSettled: transactions.isSettled,
    })
    .from(transactions)
    .where(
      and(
        eq(transactions.id, id),
        eq(transactions.userId, userId),
        isNull(transactions.deletedAt),
      ),
    )
    .for("update");

  if (!transaction) {
    return { deleted: false };
  }

  await tx
    .update(transactions)
    .set({ deletedAt: new Date() })
    .where(and(eq(transactions.id, id), eq(transactions.userId, userId)));

  if (transaction.isSettled !== false) {
    const reverseType = transaction.type === "income" ? "expense" : "income";
    const reverseDelta = computeSignedBalanceDelta(reverseType, transaction.amount);
    const updated = await tx
      .update(accounts)
      .set({ balance: sql`${accounts.balance} + ${reverseDelta}::numeric` })
      .where(
        and(
          eq(accounts.id, transaction.accountId),
          eq(accounts.userId, userId),
          isNull(accounts.deletedAt),
        ),
      )
      .returning({ id: accounts.id });

    if (updated.length === 0) {
      throw new Error("Account not found or access denied");
    }
  }

  return { deleted: true };
}
