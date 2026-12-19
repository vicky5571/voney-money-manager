import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const MIGRATION_PATH = path.resolve(
  process.cwd(),
  'supabase/migrations/0013_archived_account_ledger_support.sql',
);

function readNormalizedSql(): string {
  const rawSql = fs.readFileSync(MIGRATION_PATH, 'utf-8');
  return rawSql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

describe('0013_archived_account_ledger_support migration contract', () => {
  it('replaces update_transaction with identical signature and zero p_user_id', () => {
    const sql = readNormalizedSql();
    assert.match(
      sql,
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.update_transaction\s*\(\s*p_transaction_id\s+UUID\s*,\s*p_type\s+TEXT\s*,\s*p_amount\s+NUMERIC\s*,\s*p_category_id\s+UUID\s*,\s*p_account_id\s+UUID\s*,\s*p_transaction_date\s+DATE\s*,\s*p_note\s+TEXT\s+DEFAULT\s+NULL\s*,\s*p_is_settled\s+BOOLEAN\s+DEFAULT\s+NULL\s*\)/i,
    );
    assert.equal(/\bp_user_id\b/i.test(sql), false);
  });

  it('preserves ADR-0001 security hardening and grants', () => {
    const sql = readNormalizedSql();
    assert.match(sql, /SECURITY\s+DEFINER/i);
    assert.match(sql, /SET\s+search_path\s*=\s*''/i);
    assert.match(sql, /auth\.uid\(\)/i);
    assert.match(sql, /'NaN'::numeric/i);
    assert.match(sql, /FOR\s+UPDATE/i);
    const sig =
      'public\\.update_transaction\\s*\\(\\s*UUID\\s*,\\s*TEXT\\s*,\\s*NUMERIC\\s*,\\s*UUID\\s*,\\s*UUID\\s*,\\s*DATE\\s*,\\s*TEXT\\s*,\\s*BOOLEAN\\s*\\)';
    assert.match(sql, new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+${sig}\\s+FROM\\s+PUBLIC\\s*;`, 'i'));
    assert.match(sql, new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+${sig}\\s+FROM\\s+anon\\s*;`, 'i'));
    assert.match(sql, new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+${sig}\\s+FROM\\s+service_role\\s*;`, 'i'));
    assert.match(sql, new RegExp(`GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+${sig}\\s+TO\\s+authenticated\\s*;`, 'i'));
  });

  it('allows keeping/reversing v_old_tx.account_id when archived while blocking moving into a different archived account', () => {
    const sql = readNormalizedSql();
    assert.match(sql, /\(\s*deleted_at\s+IS\s+NULL\s+OR\s+id\s*=\s*v_old_tx\.account_id\s*\)/i);
    assert.match(sql, /\(\s*deleted_at\s+IS\s+NULL\s+OR\s+p_account_id\s*=\s*v_old_tx\.account_id\s*\)/i);
    // New-account update branch must still enforce deleted_at IS NULL
    assert.match(
      sql,
      /IF\s+v_new_settled\s+THEN[\s\S]*?WHERE\s+id\s*=\s*p_account_id[\s\S]*?AND\s+user_id\s*=\s*v_user_id[\s\S]*?AND\s+deleted_at\s+IS\s+NULL/i,
    );
  });
});
