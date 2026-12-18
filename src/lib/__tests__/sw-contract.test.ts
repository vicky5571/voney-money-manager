import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const SW_PATH = path.resolve(process.cwd(), 'public/sw.js');

describe('public/sw.js security and static-only cache contract', () => {
  it('does not precache root SSR route "/" and bumps cache version past voney-pwa-v1', () => {
    const sw = fs.readFileSync(SW_PATH, 'utf-8');
    assert.equal(/['"]voney-pwa-v1['"]/.test(sw), false);
    assert.equal(/STATIC_ASSETS\s*=\s*\[[^\]]*['"]\/['"]/.test(sw), false);
  });

  it('never caches navigation, HTML, or RSC responses across sessions', () => {
    const sw = fs.readFileSync(SW_PATH, 'utf-8');
    assert.match(sw, /request\.mode\s*===\s*['"]navigate['"]/);
    assert.match(sw, /_rsc/);
    assert.match(sw, /text\/html/);
    assert.match(sw, /url\.origin\s*!==\s*self\.location\.origin/);
    assert.equal(/caches\.match\(\s*['"]\/['"]\s*\)/.test(sw), false);
  });

  it('handles CLEAR_USER_CACHES message to purge caches on sign-out', () => {
    const sw = fs.readFileSync(SW_PATH, 'utf-8');
    assert.match(sw, /addEventListener\(\s*['"]message['"]/);
    assert.match(sw, /CLEAR_USER_CACHES/);
    assert.match(sw, /caches\.delete/);
  });
});
