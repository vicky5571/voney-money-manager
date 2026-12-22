import { cookies } from 'next/headers';
import { createClient } from '@/lib/supabase/server';
import {
  THEME_COOKIE_NAME,
  parseThemeCookieValue,
  themeConfigSchema,
  type ThemeConfigRecord,
} from '@/lib/validations/theme';

export interface AuthenticatedThemeBootstrap {
  userId: string;
  remoteTheme: ThemeConfigRecord | null;
}

/** Reads and Zod-validates the non-HttpOnly voney_theme SSR cookie (0 DB queries). */
export async function getCookieThemeConfig(): Promise<ThemeConfigRecord | null> {
  const cookieStore = await cookies();
  return parseThemeCookieValue(cookieStore.get(THEME_COOKIE_NAME)?.value);
}

/** Loads the authenticated user's persisted theme_config via @supabase/ssr. */
export async function getAuthenticatedThemeBootstrap(): Promise<AuthenticatedThemeBootstrap | null> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  const { data, error } = await supabase
    .from('users')
    .select('theme_config')
    .eq('id', user.id)
    .maybeSingle();

  if (error || !data || data.theme_config == null) {
    return { userId: user.id, remoteTheme: null };
  }

  const parsed = themeConfigSchema.safeParse(data.theme_config);
  return {
    userId: user.id,
    remoteTheme: parsed.success ? parsed.data : null,
  };
}
