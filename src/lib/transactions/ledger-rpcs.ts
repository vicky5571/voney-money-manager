import type { RpcCapableClient } from "@/lib/accounts/adjust-balance";
import { fromCents, toCents } from "@/lib/utils";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface CreateTransferRpcInput {
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  transactionDate: string;
  note?: string;
  outTxId?: string;
  inTxId?: string;
}

export interface CreateTransferRpcResult {
  alreadyExists: boolean;
  outTxId: string;
  inTxId: string | null;
}

export interface PayRecurringBillRpcResult {
  transactionId: string;
  newBalance: number;
  lastPaidDate: string;
  nextDueDate: string;
}

export interface UpdateTransactionRpcInput {
  transactionId: string;
  type: "income" | "expense";
  amount: number;
  categoryId: string;
  accountId: string;
  transactionDate: string;
  note?: string;
  isSettled?: boolean;
}

export interface UpdateTransactionRpcResult {
  transactionId: string;
  isSettled: boolean;
}

function normalizePositiveAmount(amount: number, errorMessage: string): number {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error(errorMessage);
  }
  const normalized = Number(fromCents(toCents(amount)));
  if (!Number.isFinite(normalized) || normalized <= 0) {
    throw new Error(errorMessage);
  }
  return normalized;
}

function asRecord(value: unknown, errorMessage: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(errorMessage);
  }
  return value as Record<string, unknown>;
}

/**
 * Executes an inter-account transfer atomically via the `create_transfer` PostgreSQL RPC.
 */
export async function createTransferAtomic(
  supabase: RpcCapableClient,
  input: CreateTransferRpcInput,
): Promise<CreateTransferRpcResult> {
  if (!input.fromAccountId?.trim() || !input.toAccountId?.trim()) {
    throw new Error("Invalid account ID");
  }
  if (input.fromAccountId === input.toAccountId) {
    throw new Error("Source and destination accounts must be different");
  }
  const normalizedAmount = normalizePositiveAmount(
    input.amount,
    "Transfer amount must be greater than 0",
  );
  if (!ISO_DATE_RE.test(input.transactionDate)) {
    throw new Error("Invalid transaction date");
  }

  const trimmedNote = input.note?.trim();
  const { data, error } = await supabase.rpc("create_transfer", {
    p_from_account_id: input.fromAccountId,
    p_to_account_id: input.toAccountId,
    p_amount: normalizedAmount,
    p_transaction_date: input.transactionDate,
    p_note: trimmedNote ? trimmedNote : null,
    p_out_tx_id: input.outTxId ?? null,
    p_in_tx_id: input.inTxId ?? null,
  });

  if (error) {
    throw new Error(error.message || "Failed to create transfer");
  }

  const payload = asRecord(data, "Invalid transfer response returned by RPC");
  const outTxId = typeof payload.out_tx_id === "string" ? payload.out_tx_id : "";
  if (!outTxId) {
    throw new Error("Invalid transfer response returned by RPC");
  }

  return {
    alreadyExists: Boolean(payload.already_exists),
    outTxId,
    inTxId: typeof payload.in_tx_id === "string" ? payload.in_tx_id : null,
  };
}

/**
 * Marks a recurring bill as paid atomically via the `pay_recurring_bill` PostgreSQL RPC.
 */
export async function payRecurringBillAtomic(
  supabase: RpcCapableClient,
  billId: string,
  paidDate?: string,
): Promise<PayRecurringBillRpcResult> {
  if (!billId?.trim()) {
    throw new Error("Invalid bill ID");
  }
  if (paidDate !== undefined && !ISO_DATE_RE.test(paidDate)) {
    throw new Error("Invalid paid date");
  }

  const { data, error } = await supabase.rpc("pay_recurring_bill", {
    p_bill_id: billId,
    p_paid_date: paidDate ?? null,
  });

  if (error) {
    throw new Error(error.message || "Failed to pay recurring bill");
  }

  const payload = asRecord(data, "Invalid bill payment response returned by RPC");
  const transactionId =
    typeof payload.transaction_id === "string" ? payload.transaction_id : "";
  const newBalance = Number(payload.new_balance);
  const lastPaidDate =
    typeof payload.last_paid_date === "string" ? payload.last_paid_date : "";
  const nextDueDate =
    typeof payload.next_due_date === "string" ? payload.next_due_date : "";

  if (!transactionId || !Number.isFinite(newBalance) || !lastPaidDate || !nextDueDate) {
    throw new Error("Invalid bill payment response returned by RPC");
  }

  return { transactionId, newBalance, lastPaidDate, nextDueDate };
}

/**
 * Updates a transaction and adjusts affected account balance(s) atomically via `update_transaction`.
 */
export async function updateTransactionAtomic(
  supabase: RpcCapableClient,
  input: UpdateTransactionRpcInput,
): Promise<UpdateTransactionRpcResult> {
  if (!input.transactionId?.trim()) {
    throw new Error("Invalid transaction ID");
  }
  if (!input.categoryId?.trim() || !input.accountId?.trim()) {
    throw new Error("Invalid category or account ID");
  }
  const normalizedAmount = normalizePositiveAmount(
    input.amount,
    "Amount must be greater than 0",
  );
  if (!ISO_DATE_RE.test(input.transactionDate)) {
    throw new Error("Invalid transaction date");
  }

  const trimmedNote = input.note?.trim();
  const { data, error } = await supabase.rpc("update_transaction", {
    p_transaction_id: input.transactionId,
    p_type: input.type,
    p_amount: normalizedAmount,
    p_category_id: input.categoryId,
    p_account_id: input.accountId,
    p_transaction_date: input.transactionDate,
    p_note: trimmedNote ? trimmedNote : null,
    p_is_settled: input.isSettled ?? null,
  });

  if (error) {
    throw new Error(error.message || "Failed to update transaction");
  }

  const payload = asRecord(data, "Invalid update transaction response returned by RPC");
  const transactionId =
    typeof payload.transaction_id === "string" ? payload.transaction_id : "";
  if (!transactionId || typeof payload.is_settled !== "boolean") {
    throw new Error("Invalid update transaction response returned by RPC");
  }

  return {
    transactionId,
    isSettled: payload.is_settled,
  };
}
