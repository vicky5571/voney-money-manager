import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const MIGRATION_PATH = path.resolve(
  process.cwd(),
  'supabase/migrations/0011_harden_increment_account_balance.sql',
);

describe('0011_harden_increment_account_balance migration contract', () => {
  it('drops the insecure 3-argument increment_account_balance overload', () => {
    const sql = fs.readFileSync(MIGRATION_PATH, 'utf-8');
    assert.match(
      sql,
      /DROP\s+FUNCTION\s+IF\s+EXISTS\s+public\.increment_account_balance\s*\(\s*UUID\s*,\s*NUMERIC\s*,\s*UUID\s*\)\s*;/i,
    );
  });

  it('defines a 2-argument SECURITY DEFINER function deriving auth.uid() without p_user_id', () => {
    const rawSql = fs.readFileSync(MIGRATION_PATH, 'utf-8');
    const sql = rawSql
      .replace(/--.*$/gm, '')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    assert.match(
      sql,
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.increment_account_balance\s*\(\s*p_account_id\s+UUID\s*,\s*p_amount\s+NUMERIC\s*\)/i,
    );
    assert.equal(/\bp_user_id\b/i.test(sql), false);
    assert.match(sql, /SECURITY\s+DEFINER/i);
    assert.match(sql, /SET\s+search_path\s*=\s*''/i);
    assert.match(sql, /auth\.uid\(\)/i);
    assert.match(sql, /p_amount\s*=\s*'NaN'::numeric/i);
    assert.match(sql, /deleted_at\s+IS\s+NULL/i);
  });

  it('revokes public/anon/service_role execute access and grants execute only to authenticated', () => {
    const sql = fs.readFileSync(MIGRATION_PATH, 'utf-8');
    assert.match(
      sql,
      /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.increment_account_balance\s*\(\s*UUID\s*,\s*NUMERIC\s*\)\s+FROM\s+PUBLIC\s*;/i,
    );
    assert.match(
      sql,
      /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.increment_account_balance\s*\(\s*UUID\s*,\s*NUMERIC\s*\)\s+FROM\s+anon\s*;/i,
    );
    assert.match(
      sql,
      /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.increment_account_balance\s*\(\s*UUID\s*,\s*NUMERIC\s*\)\s+FROM\s+service_role\s*;/i,
    );
    assert.match(
      sql,
      /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.increment_account_balance\s*\(\s*UUID\s*,\s*NUMERIC\s*\)\s+TO\s+authenticated\s*;/i,
    );
  });
});
