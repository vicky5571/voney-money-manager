import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeBalanceAdjustment,
  computeSignedBalanceDelta,
} from "@/lib/transactions/balance-math";

describe("computeSignedBalanceDelta", () => {
  it("normalizes decimal string and numeric amounts via cents", () => {
    assert.equal(computeSignedBalanceDelta("income", "12500.50"), "12500.50");
    assert.equal(computeSignedBalanceDelta("expense", "12500.50"), "-12500.50");
    assert.equal(computeSignedBalanceDelta("income", 100.1 + 200.2), "300.30");
  });

  it("rejects non-positive or non-finite transaction amounts", () => {
    assert.throws(
      () => computeSignedBalanceDelta("expense", 0),
      /Amount must be greater than 0/,
    );
    assert.throws(
      () => computeSignedBalanceDelta("income", Number.NaN),
      /Invalid amount/,
    );
  });
});

describe("computeBalanceAdjustment", () => {
  it("computes exact cents difference without float drift", () => {
    const res = computeBalanceAdjustment("100000.10", 125000.3);
    assert.equal(res.changed, true);
    assert.equal(res.type, "income");
    assert.equal(res.difference, 25000.2);
    assert.equal(res.absAmountDecimal, "25000.20");
    assert.equal(res.targetBalanceDecimal, "125000.30");
  });

  it("returns changed=false when target matches current balance in cents", () => {
    const res = computeBalanceAdjustment("50000.00", 50000);
    assert.equal(res.changed, false);
    assert.equal(res.difference, 0);
  });

  it("marks negative diff as expense and rejects out-of-range balances", () => {
    const res = computeBalanceAdjustment("50000.00", 35000.25);
    assert.equal(res.changed, true);
    assert.equal(res.type, "expense");
    assert.equal(res.difference, -14999.75);
    assert.equal(res.absAmountDecimal, "14999.75");

    assert.throws(
      () => computeBalanceAdjustment("50000.00", -1),
      /Please enter a valid balance/,
    );
    assert.throws(
      () => computeBalanceAdjustment("50000.00", Number.POSITIVE_INFINITY),
      /Please enter a valid balance/,
    );
  });
});
