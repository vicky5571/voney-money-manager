import { z } from 'zod';

export const createTransactionSchema = z.object({
  id: z.string().uuid().optional(),
  type: z.enum(['income', 'expense']),
  amount: z.number().positive('Amount must be greater than 0'),
  category_id: z.string().uuid('Please select a category'),
  account_id: z.string().uuid('Please select an account'),
  transaction_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid transaction date (YYYY-MM-DD)'),
  note: z.string().max(200, 'Note must be 200 characters or less').optional(),
  is_settled: z.boolean().optional(),
});

export const updateTransactionSchema = createTransactionSchema;

export const createTransferSchema = z
  .object({
    // Offline transfers intentionally use `offline_tr_<uuid>` mapped via toDeterministicUuid()
    id: z.string().min(1).max(100).optional(),
    from_account_id: z.string().uuid('Please select a source account'),
    to_account_id: z.string().uuid('Please select a destination account'),
    amount: z
      .number()
      .finite('Invalid transfer amount')
      .positive('Transfer amount must be greater than 0')
      .max(1e12, 'Transfer amount is too large'),
    transaction_date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid transaction date (YYYY-MM-DD)'),
    note: z.string().max(200, 'Note must be 200 characters or less').optional(),
  })
  .refine((d) => d.from_account_id !== d.to_account_id, {
    message: 'Source and destination accounts must be different',
    path: ['to_account_id'],
  });

export type CreateTransactionInput = z.infer<typeof createTransactionSchema>;
export type UpdateTransactionInput = z.infer<typeof updateTransactionSchema>;
export type CreateTransferInput = z.infer<typeof createTransferSchema>;
