import { getBudgets } from "@/app/actions/budgets";
import { getCategories } from "@/app/actions/categories";
import { BudgetsClient } from "@/components/budgets-client";
import { getJakartaDateParts } from "@/lib/utils";

export default async function BudgetsPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; year?: string }>;
}) {
  const params = await searchParams;
  const jakartaNow = getJakartaDateParts();
  const month = params.month ? parseInt(params.month, 10) : jakartaNow.month;
  const year = params.year ? parseInt(params.year, 10) : jakartaNow.year;

  const [budgets, rawCategories] = await Promise.all([
    getBudgets(month, year),
    getCategories(),
  ]);

  return (
    <BudgetsClient
      initialBudgets={budgets}
      categories={rawCategories}
      initialMonth={month}
      initialYear={year}
    />
  );
}
