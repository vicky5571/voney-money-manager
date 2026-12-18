import { fromCents, toCents } from "@/lib/utils";

export interface RpcCapableClient {
  rpc(
    fn: string,
    params: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}

/**
 * Atomically adjusts an account's balance by `delta` (positive or negative)
 * via the hardened PostgreSQL RPC `increment_account_balance`, which enforces
 * `auth.uid()` ownership server-side.
 */
export async function adjustAccountBalanceAtomic(
  supabase: RpcCapableClient,
  accountId: string,
  delta: number,
): Promise<number> {
  if (!accountId || !accountId.trim()) {
    throw new Error("Invalid account ID");
  }
  if (!Number.isFinite(delta)) {
    throw new Error("Invalid balance adjustment amount");
  }

  const normalizedDelta = Number(fromCents(toCents(delta)));

  const { data, error } = await supabase.rpc("increment_account_balance", {
    p_account_id: accountId,
    p_amount: normalizedDelta,
  });

  if (error) {
    throw new Error(error.message || "Failed to update account balance");
  }

  if (data === null || data === undefined) {
    throw new Error("Account not found or access denied");
  }

  const newBalance = Number(data);
  if (!Number.isFinite(newBalance)) {
    throw new Error("Invalid account balance returned by RPC");
  }

  return newBalance;
}
