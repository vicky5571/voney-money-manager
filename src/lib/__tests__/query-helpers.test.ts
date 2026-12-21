import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeAccountLabel,
  sanitizeSearch,
  toDeterministicUuid,
} from '@/lib/transactions/query-helpers';

describe('query-helpers', () => {
  it('formats active and archived accounts in object, array, and null shapes', () => {
    assert.deepEqual(
      normalizeAccountLabel({ id: '1', accounts: { id: 'a', name: 'BCA', deleted_at: null } }),
      { id: '1', accounts: { id: 'a', name: 'BCA', deleted_at: null } },
    );
    assert.deepEqual(
      normalizeAccountLabel({
        id: '2',
        accounts: { id: 'a', name: 'BCA', deleted_at: '2026-12-19T00:00:00.000Z' },
      }),
      {
        id: '2',
        accounts: { id: 'a', name: 'BCA (Archived)', deleted_at: '2026-12-19T00:00:00.000Z' },
      },
    );
    assert.deepEqual(
      normalizeAccountLabel({
        id: '3',
        accounts: [{ name: 'Cash', deleted_at: '2026-12-19T00:00:00.000Z' }],
      }),
      {
        id: '3',
        accounts: [{ name: 'Cash (Archived)', deleted_at: '2026-12-19T00:00:00.000Z' }],
      },
    );
    assert.deepEqual(normalizeAccountLabel({ id: '4', accounts: null }), {
      id: '4',
      accounts: null,
    });
  });

  it('produces deterministic RFC-4122-shaped UUIDs distinguishing _out and _in seeds', () => {
    const out1 = toDeterministicUuid('offline_tr_abc_out');
    const out2 = toDeterministicUuid('offline_tr_abc_out');
    const in1 = toDeterministicUuid('offline_tr_abc_in');
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    assert.match(out1, uuidRe);
    assert.match(in1, uuidRe);
    assert.equal(out1, out2);
    assert.notEqual(out1, in1);
  });

  it('sanitizes search input by trimming, escaping wildcards/backslashes, and capping at 50 chars', () => {
    assert.equal(sanitizeSearch(undefined), null);
    assert.equal(sanitizeSearch('   '), null);
    assert.equal(sanitizeSearch('  coffee_100% \\latte  '), 'coffee\\_100\\% \\\\latte');
    assert.equal(sanitizeSearch('a'.repeat(80))?.length, 50);
  });
});
