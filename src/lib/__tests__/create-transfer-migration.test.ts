import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const MIGRATION_PATH = path.resolve(
  process.cwd(),
  'supabase/migrations/0014_create_transfer_idempotency_guard.sql',
);

function readNormalizedSql(): string {
  const rawSql = fs.readFileSync(MIGRATION_PATH, 'utf-8');
  return rawSql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

describe('0014_create_transfer_idempotency_guard migration contract', () => {
  it('preserves the exact 0012 signature, security flags, and grants without p_user_id', () => {
    const sql = readNormalizedSql();
    assert.match(
      sql,
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.create_transfer\s*\(\s*p_from_account_id\s+UUID\s*,\s*p_to_account_id\s+UUID\s*,\s*p_amount\s+NUMERIC\s*,\s*p_transaction_date\s+DATE\s*,\s*p_note\s+TEXT\s+DEFAULT\s+NULL\s*,\s*p_out_tx_id\s+UUID\s+DEFAULT\s+NULL\s*,\s*p_in_tx_id\s+UUID\s+DEFAULT\s+NULL\s*\)/i,
    );
    assert.equal(/\bp_user_id\b/i.test(sql), false);
    assert.match(sql, /SECURITY\s+DEFINER/i);
    assert.match(sql, /SET\s+search_path\s*=\s*''/i);
    assert.match(sql, /auth\.uid\(\)/i);
    assert.match(sql, /'NaN'::numeric/i);
    const sig =
      'public\\.create_transfer\\s*\\(\\s*UUID\\s*,\\s*UUID\\s*,\\s*NUMERIC\\s*,\\s*DATE\\s*,\\s*TEXT\\s*,\\s*UUID\\s*,\\s*UUID\\s*\\)';
    assert.match(sql, new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+${sig}\\s+FROM\\s+PUBLIC\\s*;`, 'i'));
    assert.match(sql, new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+${sig}\\s+FROM\\s+anon\\s*;`, 'i'));
    assert.match(sql, new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+${sig}\\s+FROM\\s+service_role\\s*;`, 'i'));
    assert.match(sql, new RegExp(`GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+${sig}\\s+TO\\s+authenticated\\s*;`, 'i'));
  });

  it('keeps pre-lock EXISTS before inner BEGIN and wraps all writes inside one unique_violation block', () => {
    const sql = readNormalizedSql();
    const outerBeginIdx = sql.search(/\bAS\s+\$\$\s*[\s\S]*?\bBEGIN\b/i);
    assert.notEqual(outerBeginIdx, -1);
    const afterOuterBeginIdx = sql.indexOf('BEGIN', outerBeginIdx) + 'BEGIN'.length;
    const innerBeginIdx = sql.indexOf('BEGIN', afterOuterBeginIdx);
    const exceptionIdx = sql.search(/EXCEPTION\s+WHEN\s+unique_violation\s+THEN/i);
    const endIdx = sql.indexOf('END;', exceptionIdx);

    assert.equal(innerBeginIdx > afterOuterBeginIdx, true);
    assert.equal(exceptionIdx > innerBeginIdx, true);
    assert.equal(endIdx > exceptionIdx, true);

    const preBlock = sql.slice(afterOuterBeginIdx, innerBeginIdx);
    const tryBlock = sql.slice(innerBeginIdx, exceptionIdx);
    const catchBlock = sql.slice(exceptionIdx, endIdx);

    assert.match(preBlock, /p_out_tx_id\s+IS\s+NOT\s+NULL\s+AND\s+EXISTS/i);
    assert.equal(/deleted_at\s+IS\s+NULL/i.test(preBlock), false);
    assert.equal(/UPDATE\s+public\.accounts/i.test(preBlock), false);
    assert.equal(/INSERT\s+INTO\s+public\./i.test(preBlock), false);

    assert.match(tryBlock, /FOR\s+UPDATE/i);
    assert.match(tryBlock, /p_out_tx_id\s+IS\s+NOT\s+NULL\s+AND\s+EXISTS/i);
    assert.match(tryBlock, /INSERT\s+INTO\s+public\.categories/i);
    assert.equal((tryBlock.match(/UPDATE\s+public\.accounts/gi) ?? []).length, 2);
    assert.match(tryBlock, /INSERT\s+INTO\s+public\.transactions/i);

    assert.match(catchBlock, /p_out_tx_id\s+IS\s+NOT\s+NULL\s+AND\s+EXISTS/i);
    assert.match(catchBlock, /user_id\s*=\s*v_user_id/i);
    assert.match(catchBlock, /'already_exists'\s*,\s*true/i);
    assert.match(catchBlock, /\bRAISE\s*;/i);
  });
});
