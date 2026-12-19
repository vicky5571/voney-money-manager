import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import type { AuthDbTx } from '@/lib/db/auth-db';
import { accounts, recurringBills, transactions } from '@/lib/db/schema';
import { fromCents, toCents } from '@/lib/utils';

export interface ArchiveAccountResult {
  archivedBalance: number;
  archivedRecurringCount: number;
  historicalTxCount: number;
}

/**
 * Archives an account and soft-deletes its active recurring bills in one tx,
 * keeping historical transactions visible (`ADR-0004`, Option B).
 */
export async function deleteAccountInTx(
  tx: AuthDbTx,
  userId: string,
  accountId: string,
  now: Date = new Date(),
): Promise<ArchiveAccountResult> {
  const activeAccounts = await tx
    .select({ id: accounts.id, balance: accounts.balance })
    .from(accounts)
    .where(and(eq(accounts.userId, userId), isNull(accounts.deletedAt)))
    .orderBy(asc(accounts.id))
    .for('update');

  const target = activeAccounts.find((a) => a.id === accountId);
  if (!target) {
    throw new Error('Account not found');
  }
  if (activeAccounts.length <= 1) {
    throw new Error('You must have at least one account');
  }

  await tx
    .update(accounts)
    .set({ deletedAt: now })
    .where(and(eq(accounts.id, accountId), eq(accounts.userId, userId), isNull(accounts.deletedAt)));

  const archivedBills = await tx
    .update(recurringBills)
    .set({ deletedAt: now, updatedAt: now })
    .where(
      and(
        eq(recurringBills.accountId, accountId),
        eq(recurringBills.userId, userId),
        isNull(recurringBills.deletedAt),
      ),
    )
    .returning({ id: recurringBills.id });

  const [txCountRow] = await tx
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(transactions)
    .where(
      and(
        eq(transactions.accountId, accountId),
        eq(transactions.userId, userId),
        isNull(transactions.deletedAt),
      ),
    );

  return {
    archivedBalance: Number(fromCents(toCents(target.balance))),
    archivedRecurringCount: archivedBills.length,
    historicalTxCount: txCountRow?.count ?? 0,
  };
}
