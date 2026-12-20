'use server';

import { createClient } from '@/lib/supabase/server';
import { revalidatePath } from 'next/cache';
import {
  categoryIdSchema,
  categorySchema,
  reorderCategoriesSchema,
} from '@/lib/validations/category';

function revalidateCategoryPaths() {
  revalidatePath('/add');
  revalidatePath('/budgets');
  revalidatePath('/');
  revalidatePath('/transactions');
}

export async function getCategories() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not authenticated');

  const { data, error } = await supabase
    .from('categories')
    .select('*')
    .or(`user_id.eq.${user.id},is_default.eq.true`)
    .order('is_default', { ascending: false })
    .order('sort_order', { ascending: true })
    .order('name', { ascending: true });

  if (error) throw error;
  return data ?? [];
}

export async function createCategory(formData: {
  name: string;
  icon: string;
  color: string;
  type: 'income' | 'expense';
  scope?: 'personal' | 'business';
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not authenticated');

  const parsed = categorySchema.safeParse(formData);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message || 'Invalid category input');
  }
  const valid = parsed.data;

  const insertPayload: Record<string, unknown> = {
    user_id: user.id,
    name: valid.name,
    icon: valid.icon,
    color: valid.color,
    type: valid.type,
    is_default: false,
    sort_order: 100,
    scope: valid.scope ?? 'personal',
  };

  const { data, error } = await supabase
    .from('categories')
    .insert(insertPayload)
    .select()
    .single();

  if (error) throw error;

  revalidateCategoryPaths();
  return data;
}

export async function updateCategory(
  id: string,
  formData: {
    name: string;
    icon: string;
    color: string;
    type: 'income' | 'expense';
    scope?: 'personal' | 'business';
  }
) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not authenticated');

  const idParsed = categoryIdSchema.safeParse(id);
  if (!idParsed.success) {
    throw new Error(idParsed.error.issues[0]?.message || 'Invalid category ID');
  }
  const parsed = categorySchema.safeParse(formData);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message || 'Invalid category input');
  }
  const valid = parsed.data;

  const updatePayload: Record<string, unknown> = {
    name: valid.name,
    icon: valid.icon,
    color: valid.color,
    type: valid.type,
  };
  if (valid.scope !== undefined) {
    updatePayload.scope = valid.scope;
  }

  const { error } = await supabase
    .from('categories')
    .update(updatePayload)
    .eq('id', idParsed.data)
    .eq('user_id', user.id);

  if (error) throw error;

  revalidateCategoryPaths();
}

export async function deleteCategory(id: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not authenticated');

  const idParsed = categoryIdSchema.safeParse(id);
  if (!idParsed.success) {
    throw new Error(idParsed.error.issues[0]?.message || 'Invalid category ID');
  }

  // Check if category is a default system category
  const { data: existing, error: lookupError } = await supabase
    .from('categories')
    .select('is_default, user_id')
    .eq('id', idParsed.data)
    .single();

  if (lookupError) throw lookupError;

  if (!existing || existing.is_default || existing.user_id !== user.id) {
    throw new Error('System default categories cannot be deleted');
  }

  // Delete category
  const { error } = await supabase
    .from('categories')
    .delete()
    .eq('id', idParsed.data)
    .eq('user_id', user.id);

  if (error) throw error;

  revalidateCategoryPaths();
}

export async function reorderCategories(orderedIds: string[]) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error('Not authenticated');

  const parsed = reorderCategoriesSchema.safeParse(orderedIds);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message || 'Invalid category ID');
  }

  const updates = parsed.data.map((id, index) =>
    supabase
      .from('categories')
      .update({ sort_order: index })
      .eq('id', id)
      .eq('user_id', user.id)
  );

  const results = await Promise.all(updates);
  const firstError = results.find((r) => r.error)?.error;
  if (firstError) throw firstError;

  revalidateCategoryPaths();
}
