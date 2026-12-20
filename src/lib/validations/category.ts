import { z } from 'zod';

export const categorySchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Category name is required')
    .max(50, 'Category name must be 50 characters or less'),
  icon: z
    .string()
    .trim()
    .min(1, 'Icon is required')
    .max(40, 'Icon name is too long')
    .regex(/^[A-Za-z0-9]+$/, 'Invalid icon name'),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Invalid hex color'),
  type: z.enum(['income', 'expense']),
  scope: z.enum(['personal', 'business']).optional(),
});

export const categoryIdSchema = z.string().uuid('Invalid category ID');
export const reorderCategoriesSchema = z.array(categoryIdSchema);

export type CategoryInput = z.infer<typeof categorySchema>;
