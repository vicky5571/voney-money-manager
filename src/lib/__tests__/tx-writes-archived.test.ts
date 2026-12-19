import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const TX_WRITES_PATH = path.resolve(process.cwd(), 'src/lib/transactions/tx-writes.ts');

describe('tx-writes archived account reconciliation boundaries', () => {
  it('keeps isNull(accounts.deletedAt) in createTransactionInTx and relaxes it only in settle/delete account updates', () => {
    const src = fs.readFileSync(TX_WRITES_PATH, 'utf-8');
    const createBlock = src.slice(
      src.indexOf('export async function createTransactionInTx'),
      src.indexOf('export async function settleTransactionInTx'),
    );
    const settleBlock = src.slice(
      src.indexOf('export async function settleTransactionInTx'),
      src.indexOf('export async function deleteTransactionInTx'),
    );
    const deleteBlock = src.slice(src.indexOf('export async function deleteTransactionInTx'));

    assert.equal((createBlock.match(/isNull\(accounts\.deletedAt\)/g) ?? []).length >= 2, true);
    assert.match(settleBlock, /isNull\(transactions\.deletedAt\)/);
    assert.equal(/isNull\(accounts\.deletedAt\)/.test(settleBlock), false);
    assert.match(deleteBlock, /isNull\(transactions\.deletedAt\)/);
    assert.equal(/isNull\(accounts\.deletedAt\)/.test(deleteBlock), false);
  });
});
