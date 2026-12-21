# `P2-2`: Legacy Fallback Removal & Capacitor Offline Error Screen Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove the dead legacy `is_settled` / `scope` fallback in `getTransactions`, add a tracked self-contained Capacitor `errorPath` screen (`capacitor-web/offline.html`) wired in `capacitor.config.ts`, and preserve the public demo login card (`1 = C`).

**Architecture:** Replace the gitignored `webDir: 'out'` in `capacitor.config.ts` with tracked `webDir: 'capacitor-web'` + `server.errorPath: 'offline.html'`, add a zero-dependency `capacitor-web/offline.html` page retrying `https://voney-money-manager.vercel.app/` via `window.location.replace()`, remove lines `113–155` from `src/app/actions/transactions.ts`, and lock both behaviors with a fast `node:test` contract test.

**Tech Stack:** TypeScript 5.x (strict), Capacitor 8 (`@capacitor/cli ^8.5.0`, `@capacitor/android ^8.5.0`), Static HTML/CSS/JS, Node.js native test runner (`tsx --test`, zero new dependencies).

**Spec:** [2026-12-22-p2-2-fallback-cleanup-capacitor-offline-design.md](../specs/2026-12-22-p2-2-fallback-cleanup-capacitor-offline-design.md)  
**Handover:** [2026-12-22-p2-2-fallback-cleanup-capacitor-offline.md](../../handovers/2026-12-22-p2-2-fallback-cleanup-capacitor-offline.md)

## Global Constraints

- Zero new entries in `package.json` `dependencies` or `devDependencies`.
- Do NOT touch `src/app/(auth)/login/page.tsx`, `scripts/seed-demo.ts`, or `scripts/copy-demo-account.ts` (explicit user decision `1 = C`).
- Do NOT touch `P2-1` (`optimistic-reducers.ts`), `P2-4` (`README.md`), `next.config.ts`, `schema.ts`, or `supabase/migrations/`.
- Do NOT place `offline.html` under `/out/` (gitignored by `.gitignore:40`); place it in tracked `capacitor-web/offline.html`.
- `capacitor-web/offline.html` must have zero external asset URLs and must retry via `window.location.replace('https://voney-money-manager.vercel.app/')` (never `window.location.reload()`).

---

### Task 1: Contract Test, `capacitor-web/offline.html` & `capacitor.config.ts`

**Files:**
- Create: `capacitor-web/offline.html`
- Modify: `capacitor.config.ts` (`lines 6-12`)
- Test: `src/lib/__tests__/capacitor-offline-contract.test.ts`

- [x] **Step 1: Write failing contract test in `src/lib/__tests__/capacitor-offline-contract.test.ts`**

```ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const CAP_CONFIG_PATH = path.resolve(ROOT, 'capacitor.config.ts');
const OFFLINE_HTML_PATH = path.resolve(ROOT, 'capacitor-web/offline.html');
const TRANSACTIONS_ACTION_PATH = path.resolve(ROOT, 'src/app/actions/transactions.ts');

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
    const src = fs.readFileSync(TRANSACTIONS_ACTION_PATH, 'utf-8');
    const start = src.indexOf('export async function getTransactions(');
    const end = src.indexOf('export async function getMonthSummary(');
    const fnBlock = src.slice(start, end);

    assert.equal(fnBlock.includes('PGRST204'), false);
    assert.equal(fnBlock.includes('42703'), false);
    assert.equal(fnBlock.includes('fallbackQuery'), false);
    assert.match(fnBlock, /if\s*\(\s*error\s*\)\s*throw\s+error\s*;/);
  });
});
```

- [x] **Step 2: Run test to verify failure**

Run: `npx tsx --test src/lib/__tests__/capacitor-offline-contract.test.ts`  
Expected: FAIL (`3` failing — missing `offline.html`, old `capacitor.config.ts`, fallback still in `transactions.ts`).

- [x] **Step 3: Create `capacitor-web/offline.html`**

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <title>Voney — Unable to connect</title>
    <style>
      :root {
        --bg: #f9fafb;
        --card: #ffffff;
        --text: #111827;
        --muted: #6b7280;
        --border: #e5e7eb;
        --accent: #10b981;
        --accent-hover: #059669;
        --accent-soft: #ecfdf5;
      }
      @media (prefers-color-scheme: dark) {
        :root {
          --bg: #09090b;
          --card: #18181b;
          --text: #f4f4f5;
          --muted: #a1a1aa;
          --border: #27272a;
          --accent-soft: rgba(16, 185, 129, 0.14);
        }
      }
      * {
        box-sizing: border-box;
      }
      html,
      body {
        margin: 0;
        min-height: 100%;
        background: var(--bg);
        color: var(--text);
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      }
      main {
        min-height: 100vh;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 24px;
      }
      .card {
        width: 100%;
        max-width: 360px;
        background: var(--card);
        border: 1px solid var(--border);
        border-radius: 20px;
        padding: 32px 24px;
        text-align: center;
      }
      .icon {
        width: 56px;
        height: 56px;
        margin: 0 auto 20px;
        border-radius: 16px;
        background: var(--accent-soft);
        color: var(--accent);
        display: flex;
        align-items: center;
        justify-content: center;
      }
      h1 {
        margin: 0 0 8px;
        font-size: 20px;
        font-weight: 700;
        letter-spacing: -0.02em;
      }
      p {
        margin: 0 0 24px;
        font-size: 14px;
        line-height: 1.5;
        color: var(--muted);
      }
      button {
        width: 100%;
        min-height: 48px;
        border: 0;
        border-radius: 12px;
        background: var(--accent);
        color: #ffffff;
        font-size: 15px;
        font-weight: 600;
        cursor: pointer;
      }
      button:active {
        background: var(--accent-hover);
      }
      button:disabled {
        opacity: 0.7;
        cursor: default;
      }
    </style>
  </head>
  <body>
    <main>
      <section class="card" aria-labelledby="offline-title">
        <div class="icon" aria-hidden="true">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="2" x2="22" y1="2" y2="22" />
            <path d="M8.5 16.5a5 5 0 0 1 7 0" />
            <path d="M2 8.82a15 15 0 0 1 4.17-2.65" />
            <path d="M10.66 5c4.01-.36 8.14.9 11.34 3.76" />
            <path d="M16.85 11.25a10 10 0 0 1 2.22 1.68" />
            <path d="M5 12.86a10 10 0 0 1 5.17-2.69" />
            <line x1="12" x2="12.01" y1="20" y2="20" />
          </svg>
        </div>
        <h1 id="offline-title">Unable to connect</h1>
        <p>Check your internet connection or try again in a moment.</p>
        <button id="retry-btn" type="button">Try Again</button>
      </section>
    </main>
    <script>
      (function () {
        var btn = document.getElementById('retry-btn');
        function retry() {
          if (!btn || btn.disabled) return;
          btn.disabled = true;
          btn.textContent = 'Connecting...';
          window.location.replace('https://voney-money-manager.vercel.app/');
        }
        if (btn) btn.addEventListener('click', retry);
        window.addEventListener('online', retry);
      })();
    </script>
  </body>
</html>
```

- [x] **Step 4: Update `capacitor.config.ts`**

```ts
import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.voney.twa',
  appName: 'Voney',
  webDir: 'capacitor-web',
  // Keep SSR on Vercel — Capacitor loads live URL with a local error fallback.
  // `next export` is incompatible with Server Actions, src/proxy.ts,
  // @supabase/ssr cookies, and Drizzle withAuthDb (:6543).
  server: {
    url: 'https://voney-money-manager.vercel.app',
    cleartext: false,
    errorPath: 'offline.html',
  },
  plugins: {
    SplashScreen: { launchShowDuration: 300, backgroundColor: '#FFFFFF' },
    PushNotifications: { presentationOptions: ['badge', 'sound', 'alert'] },
  },
};

export default config;
```

---

### Task 2: Delete Legacy `is_settled` / `scope` Fallback in `getTransactions`

**Files:**
- Modify: `src/app/actions/transactions.ts` (`lines 112-156`)

- [x] **Step 1: Replace lines `112–156` in `src/app/actions/transactions.ts`**

Change:
```ts
  let { data, count, error } = await query;
  if (error && (error.message?.includes("is_settled") || error.message?.includes("scope") || error.code === "PGRST204" || error.code === "42703")) {
    // ... 42-line legacy fallback query ...
  }
  if (error) throw error;
```
To:
```ts
  const { data, count, error } = await query;
  if (error) throw error;
```

- [x] **Step 2: Run contract test to verify all 3 checks pass**

Run: `npx tsx --test src/lib/__tests__/capacitor-offline-contract.test.ts`  
Expected: PASS (`3` tests, `0` failures).

---

### Task 3: Verification Gates, Gitignore Check & Tracking Docs

**Files:**
- Modify: `docs/SESSION_STATE.md`, `docs/audit-remaining-issues.md`, `CHANGELOG.md`

- [x] **Step 1: Verify `capacitor-web/offline.html` is NOT gitignored and run all gates**

```bash
git check-ignore -v capacitor-web/offline.html || echo "TRACKED_OK"
npm run drift:check
npm test
npm run lint
npm run build:check
npm run build
```
Expected: `TRACKED_OK`, `drift:check` `✅ No drift detected`, `npm test` `0` failures (`3` env-gated skips in `rls.test.ts`), `lint` `0` errors, `build:check` `0` errors, `build` `exit 0`.

- [x] **Step 2: Update `docs/SESSION_STATE.md`, `docs/audit-remaining-issues.md`, and `CHANGELOG.md`, then commit**

Note in docs:
- Demo login card intentionally kept (`1 = C`).
- Android APK picks up `offline.html` + `errorPath` on next `npx cap sync android` + APK rebuild.
- Commit trailers:
  ```text
  Spec: docs/superpowers/specs/2026-12-22-p2-2-fallback-cleanup-capacitor-offline-design.md
  Plan: docs/superpowers/plans/2026-12-22-p2-2-fallback-cleanup-capacitor-offline.md
  ```

