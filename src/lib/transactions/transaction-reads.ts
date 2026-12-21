import type { createClient } from '@/lib/supabase/server';
import { getJakartaMonthRange } from '@/lib/utils';
import { normalizeAccountLabel, sanitizeSearch } from './query-helpers';

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

export async function getTransactionsInClient(
  supabase: SupabaseServerClient,
  userId: string,
  params: {
    page?: number;
    limit?: number;
    type?: 'income' | 'expense';
    search?: string;
    month?: number;
    year?: number;
  },
) {
  const { page = 1, limit = 20, type, search, month, year } = params;
  let query = supabase
    .from('transactions')
    .select(
      `
      id, type, amount, note, transaction_date, is_settled, created_at,
      categories ( id, name, icon, color, scope ),
      accounts ( id, name, deleted_at )
    `,
      { count: 'exact' },
    )
    .eq('user_id', userId)
    .is('deleted_at', null)
    .order('transaction_date', { ascending: false })
    .order('created_at', { ascending: false })
    .range((page - 1) * limit, page * limit - 1);

  if (type) query = query.eq('type', type);
  const safeSearch = sanitizeSearch(search);
  if (safeSearch) query = query.ilike('note', `%${safeSearch}%`);
  if (month && year) {
    const { startDate, endDate } = getJakartaMonthRange(month, year);
    query = query.gte('transaction_date', startDate).lte('transaction_date', endDate);
  }

  const { data, count, error } = await query;
  if (error) throw error;

  return {
    transactions: (data ?? []).map(normalizeAccountLabel),
    total: count ?? 0,
    hasMore: (count ?? 0) > page * limit,
  };
}

export async function getTransactionCountsInClient(
  supabase: SupabaseServerClient,
  userId: string,
  search?: string,
  month?: number,
  year?: number,
) {
  const buildQuery = (type: 'income' | 'expense') => {
    let q = supabase
      .from('transactions')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .is('deleted_at', null)
      .eq('type', type);
    const safeSearch = sanitizeSearch(search);
    if (safeSearch) q = q.ilike('note', `%${safeSearch}%`);
    if (month && year) {
      const { startDate, endDate } = getJakartaMonthRange(month, year);
      q = q.gte('transaction_date', startDate).lte('transaction_date', endDate);
    }
    return q;
  };

  const [{ count: incomeCount }, { count: expenseCount }] = await Promise.all([
    buildQuery('income'),
    buildQuery('expense'),
  ]);

  return {
    all: (incomeCount ?? 0) + (expenseCount ?? 0),
    income: incomeCount ?? 0,
    expense: expenseCount ?? 0,
  };
}

export async function getTransactionsForExportInClient(
  supabase: SupabaseServerClient,
  userId: string,
  params: {
    month?: number;
    year?: number;
    type?: 'income' | 'expense';
    search?: string;
  },
) {
  const { month, year, type, search } = params;
  let query = supabase
    .from('transactions')
    .select(
      `
      id, type, amount, note, transaction_date,
      categories ( name ),
      accounts ( name, deleted_at )
    `,
    )
    .eq('user_id', userId)
    .is('deleted_at', null)
    .order('transaction_date', { ascending: false })
    .order('created_at', { ascending: false });

  if (type) query = query.eq('type', type);
  const safeSearch = sanitizeSearch(search);
  if (safeSearch) query = query.ilike('note', `%${safeSearch}%`);
  if (month && year) {
    const { startDate, endDate } = getJakartaMonthRange(month, year);
    query = query.gte('transaction_date', startDate).lte('transaction_date', endDate);
  }

  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map(normalizeAccountLabel);
}

export async function getTransactionByIdInClient(
  supabase: SupabaseServerClient,
  userId: string,
  id: string,
) {
  const { data, error } = await supabase
    .from('transactions')
    .select(
      'id, type, amount, note, transaction_date, is_settled, category_id, account_id, accounts ( id, name, deleted_at )',
    )
    .eq('id', id)
    .eq('user_id', userId)
    .is('deleted_at', null)
    .single();

  if (error) throw error;
  return data;
}
