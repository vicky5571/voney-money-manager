import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const CAP_CONFIG_PATH = path.resolve(ROOT, 'capacitor.config.ts');
const OFFLINE_HTML_PATH = path.resolve(ROOT, 'capacitor-web/offline.html');
const TRANSACTION_READS_PATH = path.resolve(ROOT, 'src/lib/transactions/transaction-reads.ts');

describe('P2-2 Capacitor offline errorPath & getTransactions fallback removal', () => {
  it('configures tracked webDir capacitor-web and server.errorPath without next export claim', () => {
    const config = fs.readFileSync(CAP_CONFIG_PATH, 'utf-8');
    assert.match(config, /webDir:\s*['"]capacitor-web['"]/);
    assert.match(config, /url:\s*['"]https:\/\/voney-money-manager\.vercel\.app['"]/);
    assert.match(config, /cleartext:\s*false/);
    assert.match(config, /errorPath:\s*['"]offline\.html['"]/);
    assert.equal(/switch to `next export`/i.test(config), false);
  });

  it('ships self-contained capacitor-web/offline.html retrying live app URL via replace()', () => {
    const html = fs.readFileSync(OFFLINE_HTML_PATH, 'utf-8');
    assert.match(html, /Unable to connect/i);
    assert.match(html, /window\.location\.replace\(['"]https:\/\/voney-money-manager\.vercel\.app\/['"]\)/);
    assert.equal(/location\.reload\s*\(/i.test(html), false);
    // Zero external stylesheet, script, image, or font references
    assert.equal(/(?:src|href)\s*=\s*['"]https?:/i.test(html), false);
    assert.equal(/url\(\s*['"]?https?:/i.test(html), false);
  });

  it('removes legacy is_settled/scope column fallback from getTransactions while keeping error throw', () => {
    const src = fs.readFileSync(TRANSACTION_READS_PATH, 'utf-8');
    const start = src.indexOf('export async function getTransactionsInClient(');
    const end = src.indexOf('export async function getTransactionCountsInClient(');
    const fnBlock = src.slice(start, end);

    assert.equal(fnBlock.includes('PGRST204'), false);
    assert.equal(fnBlock.includes('42703'), false);
    assert.equal(fnBlock.includes('fallbackQuery'), false);
    assert.match(fnBlock, /if\s*\(\s*error\s*\)\s*throw\s+error\s*;/);
  });
});
