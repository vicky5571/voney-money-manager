import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeMonthlyCashflowFromBuckets,
  type MonthlyCategoryBucket,
} from "@/lib/db/monthly-summary";
import { isTransferRecord } from "@/lib/db/predicates";

describe("isTransferRecord", () => {
  it("detects transfers by category name or Transfer to/from note prefix", () => {
    assert.equal(isTransferRecord({ note: "Coffee", categories: { name: "Transfer" } }), true);
    assert.equal(isTransferRecord({ note: "Transfer to BCA", categories: { name: "Other" } }), true);
    assert.equal(isTransferRecord({ note: "Transfer from Cash", categories: null }), true);
    assert.equal(isTransferRecord({ note: "Lunch", categories: { name: "Food" } }), false);
  });
});

describe("computeMonthlyCashflowFromBuckets", () => {
  it("rolls positive business net profit into effectiveIncome and isolates personal expense breakdown", () => {
    const buckets: MonthlyCategoryBucket[] = [
      {
        categoryId: "c1",
        categoryName: "Salary",
        categoryIcon: "Banknote",
        categoryColor: "#22C55E",
        scope: "personal",
        type: "income",
        totalAmount: "5000000.00",
        txCount: 1,
      },
      {
        categoryId: "c2",
        categoryName: "Food",
        categoryIcon: "UtensilsCrossed",
        categoryColor: "#EF4444",
        scope: "personal",
        type: "expense",
        totalAmount: "1500000.50",
        txCount: 4,
      },
      {
        categoryId: "c3",
        categoryName: "Shopping",
        categoryIcon: "ShoppingBag",
        categoryColor: "#EC4899",
        scope: "personal",
        type: "expense",
        totalAmount: "500000.50",
        txCount: 2,
      },
      {
        categoryId: "c4",
        categoryName: "Client Project",
        categoryIcon: "Briefcase",
        categoryColor: "#6366F1",
        scope: "business",
        type: "income",
        totalAmount: "3000000.00",
        txCount: 2,
      },
      {
        categoryId: "c5",
        categoryName: "Business Expense",
        categoryIcon: "Receipt",
        categoryColor: "#8B5CF6",
        scope: "business",
        type: "expense",
        totalAmount: "1000000.00",
        txCount: 1,
      },
    ];

    const summary = computeMonthlyCashflowFromBuckets(buckets);

    assert.equal(summary.personalIncome, 5000000);
    assert.equal(summary.personalExpense, 2000001);
    assert.equal(summary.businessRevenue, 3000000);
    assert.equal(summary.businessExpenses, 1000000);
    assert.equal(summary.businessNetProfit, 2000000);
    assert.equal(summary.businessProfitMargin, 67);
    assert.equal(summary.businessTransactionCount, 3);
    assert.equal(summary.hasBusinessActivity, true);
    assert.equal(summary.effectiveIncome, 7000000);
    assert.equal(summary.net, 4999999);
    assert.equal(summary.sortedCategories[0].name, "Food");
    assert.equal(summary.sortedCategories[0].amount, 1500000.5);
  });

  it("does not subtract negative business net profit from personal income", () => {
    const summary = computeMonthlyCashflowFromBuckets([
      {
        categoryId: "c1",
        categoryName: "Salary",
        categoryIcon: "Banknote",
        categoryColor: "#22C55E",
        scope: "personal",
        type: "income",
        totalAmount: "1000000.00",
        txCount: 1,
      },
      {
        categoryId: "c4",
        categoryName: "Business Expense",
        categoryIcon: "Receipt",
        categoryColor: "#8B5CF6",
        scope: "business",
        type: "expense",
        totalAmount: "400000.00",
        txCount: 1,
      },
    ]);

    assert.equal(summary.businessNetProfit, -400000);
    assert.equal(summary.effectiveIncome, 1000000);
  });
});
