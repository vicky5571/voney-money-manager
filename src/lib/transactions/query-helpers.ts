import { createHash } from 'node:crypto';
import { formatAccountDisplayName } from '@/lib/accounts/account-label';

export function normalizeAccountLabel<T>(row: T): T {
  const rec = row as {
    accounts?:
      | { name?: string; deleted_at?: string | null }
      | Array<{ name?: string; deleted_at?: string | null }>
      | null;
  };
  const acc = rec.accounts;
  if (!acc) return row;
  const format = (a: { name?: string; deleted_at?: string | null }) =>
    a.name ? { ...a, name: formatAccountDisplayName(a.name, a.deleted_at) } : a;
  return {
    ...row,
    accounts: Array.isArray(acc) ? acc.map(format) : format(acc),
  };
}

/** Generate deterministic RFC-compliant UUID from string seed (e.g. for offline transfer idempotency) */
export function toDeterministicUuid(input: string): string {
  const hash = createHash('sha256').update(input).digest('hex');
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    '4' + hash.slice(13, 16),
    ((parseInt(hash.slice(16, 18), 16) & 0x3f) | 0x80).toString(16) + hash.slice(18, 20),
    hash.slice(20, 32),
  ].join('-');
}

/** Sanitize user search for PostgREST ilike: escape % _ \ and limit length to prevent DoS */
export function sanitizeSearch(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().slice(0, 50);
  if (!trimmed) return null;
  return trimmed.replace(/[%_\\]/g, '\\$&');
}
