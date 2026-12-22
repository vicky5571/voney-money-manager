import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const MIGRATION_PATH = path.resolve(
  process.cwd(),
  'supabase/migrations/0015_user_theme_config.sql',
);

function readNormalizedSql(): string {
  const rawSql = fs.readFileSync(MIGRATION_PATH, 'utf-8');
  return rawSql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

describe('0015_user_theme_config migration contract', () => {
  it('adds nullable theme_config JSONB column idempotently on public.users', () => {
    const sql = readNormalizedSql();
    assert.match(sql, /ALTER\s+TABLE\s+public\.users/i);
    assert.match(
      sql,
      /ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+theme_config\s+JSONB\s+DEFAULT\s+NULL/i,
    );
  });

  it('adds users_theme_config_object_check enforcing NULL or bounded JSON object', () => {
    const sql = readNormalizedSql();
    assert.match(sql, /users_theme_config_object_check/i);
    assert.match(sql, /theme_config\s+IS\s+NULL/i);
    assert.match(sql, /jsonb_typeof\s*\(\s*theme_config\s*\)\s*=\s*'object'/i);
    assert.match(sql, /octet_length\s*\(\s*theme_config::text\s*\)\s*<=\s*512/i);
  });

  it('avoids p_user_id, DROP statements, and handle_new_user changes', () => {
    const sql = readNormalizedSql();
    assert.equal(/\bp_user_id\b/i.test(sql), false);
    assert.equal(/\bDROP\b/i.test(sql), false);
    assert.equal(/\bhandle_new_user\b/i.test(sql), false);
  });
});
