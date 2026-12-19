import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { formatAccountDisplayName } from '@/lib/accounts/account-label';

describe('formatAccountDisplayName', () => {
  it('returns plain name when deletedAt is null or undefined', () => {
    assert.equal(formatAccountDisplayName('BCA', null), 'BCA');
    assert.equal(formatAccountDisplayName('Cash', undefined), 'Cash');
  });

  it('appends (Archived) when deletedAt is a string or Date', () => {
    assert.equal(formatAccountDisplayName('BCA', '2026-12-19T10:00:00.000Z'), 'BCA (Archived)');
    assert.equal(formatAccountDisplayName('GoPay', new Date('2026-12-19T10:00:00Z')), 'GoPay (Archived)');
  });
});
