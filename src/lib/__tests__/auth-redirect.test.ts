import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeRedirectPath } from '@/lib/auth/redirect';

describe('sanitizeRedirectPath', () => {
  it('allows safe same-origin relative paths with query strings and hashes', () => {
    assert.equal(sanitizeRedirectPath('/'), '/');
    assert.equal(sanitizeRedirectPath('/profile'), '/profile');
    assert.equal(
      sanitizeRedirectPath('/profile?tab=security#google'),
      '/profile?tab=security#google',
    );
    assert.equal(
      sanitizeRedirectPath('/transactions?month=12&year=2026'),
      '/transactions?month=12&year=2026',
    );
  });

  it('rejects protocol-relative and backslash open-redirect payloads', () => {
    assert.equal(sanitizeRedirectPath('//evil.com'), '/');
    assert.equal(sanitizeRedirectPath('//evil.com/profile'), '/');
    assert.equal(sanitizeRedirectPath('///evil.com'), '/');
    assert.equal(sanitizeRedirectPath('/\\evil.com'), '/');
    assert.equal(sanitizeRedirectPath('\\evil.com'), '/');
    assert.equal(sanitizeRedirectPath('/path\\..\\evil'), '/');
  });

  it('rejects external URLs, schemes, control characters, and relative paths missing leading slash', () => {
    assert.equal(sanitizeRedirectPath('https://evil.com'), '/');
    assert.equal(sanitizeRedirectPath('http://evil.com/login'), '/');
    assert.equal(sanitizeRedirectPath('javascript:alert(1)'), '/');
    assert.equal(sanitizeRedirectPath('data:text/html,<script>alert(1)</script>'), '/');
    assert.equal(sanitizeRedirectPath(' //evil.com'), '/');
    assert.equal(sanitizeRedirectPath('/\tevil.com'), '/');
    assert.equal(sanitizeRedirectPath('/\nevil.com'), '/');
    assert.equal(sanitizeRedirectPath('profile'), '/');
    assert.equal(sanitizeRedirectPath(''), '/');
    assert.equal(sanitizeRedirectPath(null), '/');
    assert.equal(sanitizeRedirectPath(undefined), '/');
  });
});
