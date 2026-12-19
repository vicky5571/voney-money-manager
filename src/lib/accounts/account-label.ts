/** Formats an account name for display, appending `(Archived)` when soft-deleted. */
export function formatAccountDisplayName(
  name: string,
  deletedAt?: string | Date | null,
): string {
  return deletedAt ? `${name} (Archived)` : name;
}
