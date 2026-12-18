import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const MIGRATION_PATH = path.resolve(
  process.cwd(),
  'supabase/migrations/0012_transactional_ledger_rpcs.sql',
);

function readNormalizedSql(): string {
  const rawSql = fs.readFileSync(MIGRATION_PATH, 'utf-8');
  return rawSql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

describe('0012_transactional_ledger_rpcs migration contract', () => {
  it('defines create_transfer, pay_recurring_bill, and update_transaction without p_user_id', () => {
    const sql = readNormalizedSql();

    assert.match(
      sql,
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.create_transfer\s*\(\s*p_from_account_id\s+UUID\s*,\s*p_to_account_id\s+UUID\s*,\s*p_amount\s+NUMERIC\s*,\s*p_transaction_date\s+DATE\s*,\s*p_note\s+TEXT\s+DEFAULT\s+NULL\s*,\s*p_out_tx_id\s+UUID\s+DEFAULT\s+NULL\s*,\s*p_in_tx_id\s+UUID\s+DEFAULT\s+NULL\s*\)/i,
    );
    assert.match(
      sql,
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.pay_recurring_bill\s*\(\s*p_bill_id\s+UUID\s*,\s*p_paid_date\s+DATE\s+DEFAULT\s+NULL\s*\)/i,
    );
    assert.match(
      sql,
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.update_transaction\s*\(\s*p_transaction_id\s+UUID\s*,\s*p_type\s+TEXT\s*,\s*p_amount\s+NUMERIC\s*,\s*p_category_id\s+UUID\s*,\s*p_account_id\s+UUID\s*,\s*p_transaction_date\s+DATE\s*,\s*p_note\s+TEXT\s+DEFAULT\s+NULL\s*,\s*p_is_settled\s+BOOLEAN\s+DEFAULT\s+NULL\s*\)/i,
    );
    assert.equal(/\bp_user_id\b/i.test(sql), false);
  });

  it('enforces SECURITY DEFINER, empty search_path, auth.uid(), NaN guards, FOR UPDATE locking, and deleted_at filters', () => {
    const sql = readNormalizedSql();

    assert.equal((sql.match(/SECURITY\s+DEFINER/gi) ?? []).length >= 3, true);
    assert.equal((sql.match(/SET\s+search_path\s*=\s*''/gi) ?? []).length >= 3, true);
    assert.equal((sql.match(/auth\.uid\(\)/gi) ?? []).length >= 3, true);
    assert.equal((sql.match(/'NaN'::numeric/gi) ?? []).length >= 2, true);
    assert.equal((sql.match(/FOR\s+UPDATE/gi) ?? []).length >= 3, true);
    assert.equal((sql.match(/deleted_at\s+IS\s+NULL/gi) ?? []).length >= 6, true);
    assert.match(sql, /public\.advance_recurring_next_due/i);
    assert.match(sql, /AT\s+TIME\s+ZONE\s+'Asia\/Jakarta'/i);
  });

  it('revokes public/anon/service_role execute access and grants execute only to authenticated for all 3 RPCs', () => {
    const sql = readNormalizedSql();
    const signatures = [
      'public\\.create_transfer\\s*\\(\\s*UUID\\s*,\\s*UUID\\s*,\\s*NUMERIC\\s*,\\s*DATE\\s*,\\s*TEXT\\s*,\\s*UUID\\s*,\\s*UUID\\s*\\)',
      'public\\.pay_recurring_bill\\s*\\(\\s*UUID\\s*,\\s*DATE\\s*\\)',
      'public\\.update_transaction\\s*\\(\\s*UUID\\s*,\\s*TEXT\\s*,\\s*NUMERIC\\s*,\\s*UUID\\s*,\\s*UUID\\s*,\\s*DATE\\s*,\\s*TEXT\\s*,\\s*BOOLEAN\\s*\\)',
    ];

    for (const sig of signatures) {
      assert.match(sql, new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+${sig}\\s+FROM\\s+PUBLIC\\s*;`, 'i'));
      assert.match(sql, new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+${sig}\\s+FROM\\s+anon\\s*;`, 'i'));
      assert.match(sql, new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+${sig}\\s+FROM\\s+service_role\\s*;`, 'i'));
      assert.match(sql, new RegExp(`GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+${sig}\\s+TO\\s+authenticated\\s*;`, 'i'));
    }
  });
});
