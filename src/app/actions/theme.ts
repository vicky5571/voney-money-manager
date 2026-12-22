'use server';

import { createClient } from '@/lib/supabase/server';
import {
  themeConfigSchema,
  type ThemeConfigRecord,
} from '@/lib/validations/theme';

export interface ThemeActionResult {
  success: boolean;
  error?: string;
}

/** Persists the authenticated user's brand color theme (or null for default Emerald). */
export async function updateThemePreference(
  input: ThemeConfigRecord | null,
): Promise<ThemeActionResult> {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return { success: false, error: 'Not authenticated' };
  }

  let validated: ThemeConfigRecord | null = null;
  if (input !== null) {
    const parsed = themeConfigSchema.safeParse(input);
    if (!parsed.success) {
      return {
        success: false,
        error: parsed.error.issues[0]?.message ?? 'Invalid theme configuration',
      };
    }
    validated = parsed.data;
  }

  const { error: dbError } = await supabase
    .from('users')
    .update({ theme_config: validated })
    .eq('id', user.id);

  if (dbError) {
    return { success: false, error: dbError.message };
  }

  return { success: true };
}
