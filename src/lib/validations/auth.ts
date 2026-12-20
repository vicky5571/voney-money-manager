import { z } from 'zod';

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z.string().min(6, 'New password must be at least 6 characters'),
    confirmPassword: z.string().min(1, 'Please confirm your new password'),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'New passwords do not match',
    path: ['confirmPassword'],
  })
  .refine((data) => data.currentPassword !== data.newPassword, {
    message: 'New password must be different from your current password',
    path: ['newPassword'],
  });

export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const setInitialPasswordSchema = z
  .object({
    newPassword: z.string().min(6, 'New password must be at least 6 characters'),
    confirmPassword: z.string().min(1, 'Please confirm your new password'),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'New passwords do not match',
    path: ['confirmPassword'],
  });

export type SetInitialPasswordInput = z.infer<typeof setInitialPasswordSchema>;

export const forgotPasswordSchema = z.object({
  email: z.string().min(1, 'Email is required').email('Please enter a valid email address'),
});

export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z
  .object({
    newPassword: z.string().min(6, 'Password must be at least 6 characters'),
    confirmPassword: z.string().min(1, 'Please confirm your password'),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export const updateProfileSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, 'Display name cannot be empty')
    .max(60, 'Display name must be 60 characters or less'),
});

export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

/**
 * Determines whether a user can safely unlink a provider without being locked out.
 * A user can unlink a provider only if:
 * 1. They have an active password account (can sign in with email/password), OR
 * 2. They have at least one other linked authentication provider remaining.
 */
export function canUnlinkProvider(params: {
  hasPasswordAccount: boolean;
  linkedProviders: string[];
  providerToUnlink: string;
}): { allowed: boolean; reason?: string } {
  const remainingProviders = params.linkedProviders.filter(
    (p) => p.toLowerCase() !== params.providerToUnlink.toLowerCase()
  );

  const hasAlternativeAuth =
    params.hasPasswordAccount || remainingProviders.length > 0;

  if (!hasAlternativeAuth) {
    return {
      allowed: false,
      reason:
        'Cannot unlink your only sign-in method. Set a password first to avoid permanent account lockout.',
    };
  }

  return { allowed: true };
}

