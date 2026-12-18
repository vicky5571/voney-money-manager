import { fromCents, toCents } from "@/lib/utils";

/** Converts a positive monetary amount into a signed `decimal(12,2)` string for balance updates. */
export function computeSignedBalanceDelta(
  type: "income" | "expense",
  amount: string | number,
): string {
  const num = typeof amount === "number" ? amount : Number(amount);
  if (!Number.isFinite(num)) {
    throw new Error("Invalid amount");
  }
  const cents = toCents(num);
  if (cents <= 0) {
    throw new Error("Amount must be greater than 0");
  }
  return fromCents(type === "income" ? cents : -cents);
}

/** Computes exact integer-cents reconciliation diff and decimal strings for balance adjustment. */
export function computeBalanceAdjustment(
  currentBalance: string | number,
  newBalance: number,
): {
  changed: boolean;
  type: "income" | "expense";
  difference: number;
  absAmountDecimal: string;
  targetBalanceDecimal: string;
} {
  if (!Number.isFinite(newBalance) || newBalance < 0 || newBalance > 1e12) {
    throw new Error("Please enter a valid balance");
  }
  const currentCents = toCents(currentBalance);
  const targetCents = toCents(newBalance);
  const diffCents = targetCents - currentCents;

  if (diffCents === 0) {
    return {
      changed: false,
      type: "income",
      difference: 0,
      absAmountDecimal: "0.00",
      targetBalanceDecimal: fromCents(targetCents),
    };
  }

  return {
    changed: true,
    type: diffCents > 0 ? "income" : "expense",
    difference: Number(fromCents(diffCents)),
    absAmountDecimal: fromCents(Math.abs(diffCents)),
    targetBalanceDecimal: fromCents(targetCents),
  };
}
