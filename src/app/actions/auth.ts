'use server';

import { createClient } from '@/lib/supabase/server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  changePasswordSchema,
  setInitialPasswordSchema,
  updateProfileSchema,
  canUnlinkProvider,
  type ChangePasswordInput,
  type SetInitialPasswordInput,
} from '@/lib/validations/auth';

export interface UserProfileData {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
  provider: string;
  hasPasswordAccount: boolean;
  isGoogleLinked: boolean;
  googleEmail?: string;
}

export async function getUserProfile(): Promise<UserProfileData> {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    throw new Error('Not authenticated');
  }

  // Get user profile from public.users table or user_metadata
  const { data: dbUser } = await supabase
    .from('users')
    .select('display_name, created_at')
    .eq('id', user.id)
    .single();

  const providers = (user.app_metadata?.providers as string[] | undefined) || [];
  const identities = user.identities || [];
  const primaryProvider = (user.app_metadata?.provider as string | undefined) || (providers[0] || 'email');
  const hasPasswordAccount = providers.includes('email') || primaryProvider === 'email';

  const googleIdentity = identities.find((i) => i.provider === 'google');
  const isGoogleLinked = providers.includes('google') || Boolean(googleIdentity);
  const googleEmail = (googleIdentity?.identity_data?.email as string | undefined) || undefined;

  return {
    id: user.id,
    email: user.email || '',
    displayName:
      dbUser?.display_name || user.user_metadata?.display_name || user.user_metadata?.full_name || 'User',
    createdAt: dbUser?.created_at || user.created_at,
    provider: primaryProvider,
    hasPasswordAccount,
    isGoogleLinked,
    googleEmail,
  };
}

export async function updateUserProfile(
  displayName: string
): Promise<{ success: boolean; error?: string }> {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return { success: false, error: 'Not authenticated' };
  }

  const parsed = updateProfileSchema.safeParse({ displayName });
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message || 'Invalid display name',
    };
  }
  const trimmed = parsed.data.displayName;

  // 1. Update Auth metadata
  const { error: authError } = await supabase.auth.updateUser({
    data: { display_name: trimmed },
  });
  if (authError) {
    return { success: false, error: authError.message };
  }

  // 2. Update public.users table
  const { error: dbError } = await supabase
    .from('users')
    .update({ display_name: trimmed })
    .eq('id', user.id);

  if (dbError) {
    return { success: false, error: dbError.message };
  }

  revalidatePath('/');
  revalidatePath('/profile');
  return { success: true };
}

export async function changePasswordAction(
  input: ChangePasswordInput
): Promise<{ success: boolean; error?: string }> {
  const validation = changePasswordSchema.safeParse(input);
  if (!validation.success) {
    return {
      success: false,
      error: validation.error.issues[0]?.message || 'Invalid input data',
    };
  }

  const { currentPassword, newPassword } = validation.data;

  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user || !user.email) {
    return { success: false, error: 'Not authenticated' };
  }

  // Verify current password with isolated client
  const authClient = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { auth: { persistSession: false } }
  );

  const { error: verifyError } = await authClient.auth.signInWithPassword({
    email: user.email,
    password: currentPassword,
  });

  if (verifyError) {
    return { success: false, error: 'Current password is incorrect' };
  }

  // Update password with user session
  const { error: updateError } = await supabase.auth.updateUser({
    password: newPassword,
  });

  if (updateError) {
    return { success: false, error: updateError.message };
  }

  return { success: true };
}

export async function setInitialPasswordAction(
  input: SetInitialPasswordInput
): Promise<{ success: boolean; error?: string }> {
  const validation = setInitialPasswordSchema.safeParse(input);
  if (!validation.success) {
    return {
      success: false,
      error: validation.error.issues[0]?.message || 'Invalid input data',
    };
  }

  const { newPassword } = validation.data;

  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return { success: false, error: 'Not authenticated' };
  }

  // Update password with user session for OAuth accounts
  const { error: updateError } = await supabase.auth.updateUser({
    password: newPassword,
  });

  if (updateError) {
    return { success: false, error: updateError.message };
  }

  return { success: true };
}

export async function unlinkGoogleIdentityAction(): Promise<{
  success: boolean;
  error?: string;
}> {
  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    return { success: false, error: 'Not authenticated' };
  }

  const providers = (user.app_metadata?.providers as string[] | undefined) || [];
  const identities = user.identities || [];
  const primaryProvider = (user.app_metadata?.provider as string | undefined) || (providers[0] || 'email');
  const hasPasswordAccount = providers.includes('email') || primaryProvider === 'email';

  const linkedProviders = Array.from(
    new Set([
      ...providers,
      ...identities.map((i) => i.provider),
    ])
  );

  const check = canUnlinkProvider({
    hasPasswordAccount,
    linkedProviders,
    providerToUnlink: 'google',
  });

  if (!check.allowed) {
    return { success: false, error: check.reason || 'Cannot unlink provider' };
  }

  const googleIdentity = identities.find((i) => i.provider === 'google');
  if (!googleIdentity) {
    return { success: false, error: 'Google account is not linked' };
  }

  const { error: unlinkError } = await supabase.auth.unlinkIdentity(googleIdentity);
  if (unlinkError) {
    return { success: false, error: unlinkError.message };
  }

  revalidatePath('/profile');
  return { success: true };
}

export async function signOutAction() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  revalidatePath('/', 'layout');
  redirect('/login');
}
