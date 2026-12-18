import { and, eq, isNull, or, sql } from "drizzle-orm";
import { categories, transactions } from "./schema";

/**
 * SQL predicate excluding transfer transactions (matches `'Transfer'` category
 * or `'Transfer to%'` / `'Transfer from%'` note prefixes).
 */
export const notTransferSql = sql`NOT (
  LOWER(COALESCE(${categories.name}, '')) = 'transfer'
  OR COALESCE(${transactions.note}, '') LIKE 'Transfer to%'
  OR COALESCE(${transactions.note}, '') LIKE 'Transfer from%'
)`;

export function isCategoryAccessible(userId: string) {
  return or(
    isNull(categories.userId),
    eq(categories.userId, userId),
    eq(categories.isDefault, true),
  );
}

export function isTransferRecord(t: {
  note?: string | null;
  categories?: unknown;
}): boolean {
  const cat = Array.isArray(t.categories) ? t.categories[0] : t.categories;
  const catName = (cat as { name?: string } | null)?.name?.toLowerCase();
  return (
    catName === "transfer" ||
    (typeof t.note === "string" &&
      (t.note.startsWith("Transfer to") || t.note.startsWith("Transfer from")))
  );
}

export function activeUserTxWhere(userId: string) {
  return and(eq(transactions.userId, userId), isNull(transactions.deletedAt));
}
