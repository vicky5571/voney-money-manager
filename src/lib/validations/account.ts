import { z } from 'zod';

export const createAccountSchema = z.object({
  name: z.string().trim().min(1, 'Account name is required').max(50),
  type: z.enum(['cash', 'bank', 'e-wallet']),
  icon: z.string().optional(),
  balance: z
    .number()
    .finite('Invalid balance')
    .min(0, 'Invalid balance')
    .max(1e12, 'Invalid balance')
    .optional(),
});

export const updateAccountSchema = createAccountSchema.omit({ balance: true });
export const reorderAccountsSchema = z.array(z.string().uuid('Invalid account ID'));

export const adjustBalanceSchema = z.object({
  accountId: z.string().uuid('Invalid account ID'),
  newBalance: z
    .number()
    .finite('Please enter a valid balance')
    .min(0, 'Please enter a valid balance')
    .max(1e12, 'Please enter a valid balance'),
  note: z.string().max(200, 'Note must be 200 characters or less').optional(),
});

export type CreateAccountInput = z.infer<typeof createAccountSchema>;
export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;
export type AdjustBalanceInput = z.infer<typeof adjustBalanceSchema>;
