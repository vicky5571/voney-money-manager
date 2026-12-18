import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildBudgetChartSeries,
  mapDashboardBudgets,
} from "@/lib/db/budget-mappers";

describe("mapDashboardBudgets", () => {
  it("sums budget limits and spent amounts via cents and marks over/near flags", () => {
    const result = mapDashboardBudgets([
      {
        id: "b1",
        amount: "1000000.00",
        spent: "900000.00",
        categoryName: "Food",
        categoryIcon: "UtensilsCrossed",
        categoryColor: "#EF4444",
      },
      {
        id: "b2",
        amount: "500000.00",
        spent: "600000.00",
        categoryName: "Shopping",
        categoryIcon: "ShoppingBag",
        categoryColor: "#EC4899",
      },
    ]);

    assert.equal(result.totalBudget, 1500000);
    assert.equal(result.totalBudgetSpent, 1500000);
    assert.equal(result.categoryBudgets[0].isNear, true);
    assert.equal(result.categoryBudgets[0].isOver, false);
    assert.equal(result.categoryBudgets[1].isNear, false);
    assert.equal(result.categoryBudgets[1].isOver, true);
  });
});

describe("buildBudgetChartSeries", () => {
  it("builds recommended, actual, and projected series cleanly without timezone shifts", () => {
    const res = buildBudgetChartSeries({
      budgetAmount: 300000,
      startDate: "2026-12-01",
      endDate: "2026-12-03",
      todayStr: "2026-12-02",
      spentByDate: { "2026-12-01": 50000, "2026-12-02": 50000 },
    });

    assert.equal(res.totalDays, 3);
    assert.equal(res.daysElapsed, 2);
    assert.equal(res.daysRemaining, 1);
    assert.equal(res.dailySafeSpend, 200000);
    assert.equal(res.chartData[0].actual, 50000);
    assert.equal(res.chartData[1].actual, 100000);
    assert.equal(res.chartData[1].projected, 100000);
    assert.equal(res.chartData[2].actual, null);
    assert.equal(res.chartData[2].projected, 150000);
  });
});
