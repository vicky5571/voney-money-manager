import { sql } from "drizzle-orm";
import { getDb, type db } from "./index";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type AuthDbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface ExecutableTransaction {
  execute(query: unknown): Promise<unknown>;
}

export interface TransactionRunner<TTx extends ExecutableTransaction> {
  transaction<T>(cb: (tx: TTx) => Promise<T>): Promise<T>;
}

/** Builds the transaction-local JWT claims payload matching Supabase `auth.uid()` expectations. */
export function buildAuthClaimsPayload(userId: string): string {
  return JSON.stringify({ sub: userId, role: "authenticated" });
}

/** Sets transaction-local PostgreSQL RLS role/claims before running `fn`. */
export async function executeWithAuthDb<TTx extends ExecutableTransaction, T>(
  runner: TransactionRunner<TTx>,
  userId: string,
  fn: (tx: TTx) => Promise<T>,
): Promise<T> {
  if (!userId || !UUID_RE.test(userId)) {
    throw new Error("Not authenticated");
  }

  const claimsJson = buildAuthClaimsPayload(userId);

  return runner.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT
        set_config('role', 'authenticated', true),
        set_config('request.jwt.claim.sub', ${userId}, true),
        set_config('request.jwt.claims', ${claimsJson}, true)`,
    );
    return fn(tx);
  });
}

/**
 * Executes `fn` inside a Drizzle transaction scoped to `authenticated` + `auth.uid() = userId`
 * so PostgreSQL Row-Level Security remains enforced over pooled connections.
 */
export async function withAuthDb<T>(
  userId: string,
  fn: (tx: AuthDbTx) => Promise<T>,
): Promise<T> {
  return executeWithAuthDb(getDb(), userId, fn);
}
