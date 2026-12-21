# `P2-2`: Legacy Fallback Removal, Capacitor Offline Error Screen & Demo Login Decision Specification

- **Date:** 2026-12-22
- **Status:** Implemented Locally
- **Audit Item:** [audit-remaining-issues.md](../../audit-remaining-issues.md) (`P2-2`)
- **Related Plan:** [2026-12-22-p2-2-fallback-cleanup-capacitor-offline.md](../plans/2026-12-22-p2-2-fallback-cleanup-capacitor-offline.md)
- **Related Handover:** [2026-12-22-p2-2-fallback-cleanup-capacitor-offline.md](../../handovers/2026-12-22-p2-2-fallback-cleanup-capacitor-offline.md)

---

## 1. Executive Summary & Locked Decisions

Resolves `P2-2` from [audit-remaining-issues.md](../../audit-remaining-issues.md) based on explicit user choices (`1 = C`, `2 = A`, `3 = just P2-2`):

1. **Demo credentials (`1 = C` — Accepted Tradeoff, Keep As-Is):** Intentionally retain the Demo Account card (`voney.demo@gmail.com` / `password123`) in `src/app/(auth)/login/page.tsx` (`scripts/seed-demo.ts`, `scripts/copy-demo-account.ts`) for public portfolio demonstration. Personal/family accounts remain strictly isolated via PostgreSQL RLS and `0011`–`0013` RPC hardening.
2. **Capacitor offline cold boot (`2 = A` — Static `errorPath` Screen):** Switch `capacitor.config.ts` from the nonexistent, gitignored `webDir: 'out'` (`.gitignore:40`) to tracked `webDir: 'capacitor-web'`, bundle self-contained `capacitor-web/offline.html`, configure `server.errorPath: 'offline.html'`, and replace the misleading `next export` comment (`capacitor.config.ts:7-8` — static export is incompatible with Next.js App Router SSR, Server Actions, `src/proxy.ts`, `@supabase/ssr`, and Drizzle `withAuthDb`).
3. **Legacy `getTransactions` fallback (`3 = just P2-2`):** Delete the obsolete 43-line `is_settled` / `scope` fallback query in `src/app/actions/transactions.ts:113-155` (`0001`–`0013` are already applied; every other query assumes both columns exist).

---

## 2. UX Flow (User-Facing)

- **Android APK Cold Boot Offline / Server HTTP Error:**
  - Verified in `@capacitor/android` (`Bridge.java:547-557`, `BridgeWebViewClient.java:55-58, 85-88`, `WebViewLocalServer.java:218-221`): when `server.errorPath` is set, Capacitor loads `https://localhost/offline.html` from `android/app/src/main/assets/public/offline.html` on both main-frame connection errors (`onReceivedError`) and main-frame HTTP errors (`onReceivedHttpError`).
  - The user sees a clean, zero-dependency, emerald-themed Voney screen reading **"Unable to connect"** and **"Check your internet connection or try again in a moment."** with a `min-h-[48px]` **"Try Again"** button.
  - Clicking **"Try Again"** calls `window.location.replace('https://voney-money-manager.vercel.app/')` (never `window.location.reload()`, which would reload `offline.html` itself).
  - Limitation: does **not** enable recording new offline transactions on cold boot (offline queuing still requires loading the app online first).
- **Transactions List (`/transactions`):** Visually unchanged; schema errors (`42703` / `PGRST204`) now surface loudly via `if (error) throw error;` instead of silently degrading to `is_settled: true, scope: 'personal'`.
- **Login Page (`/login`):** Unchanged (Demo Account card preserved intentionally).

---

## 3. SSOT Schema / Type Changes

- **`src/lib/db/schema.ts` & `src/lib/validations/`:** **No changes.**

---

## 4. SQL Migration / RLS / RPC Contracts

- **Database migrations:** **None.** Migrations `0006` (`scope`) and `0007` (`is_settled`) are already applied (along with `0001`–`0013`).

---

## 5. Configuration & Code Contracts

### 5.1 `capacitor.config.ts`
- `webDir`: change `'out'` -> `'capacitor-web'` (tracked directory, NOT matched by `/out/` in `.gitignore`).
- `server`:
  ```ts
  // Keep SSR on Vercel — Capacitor loads live URL with a local error fallback.
  // Note: `next export` is incompatible with Server Actions, src/proxy.ts,
  // @supabase/ssr cookies, and Drizzle withAuthDb (:6543).
  server: {
    url: 'https://voney-money-manager.vercel.app',
    cleartext: false,
    errorPath: 'offline.html',
  },
  ```
- Existing `appId`, `appName`, `plugins` (`SplashScreen`, `PushNotifications`) stay unchanged.

### 5.2 `capacitor-web/offline.html`
- Pure self-contained HTML + inline `<style>` + tiny inline `<script>` (`<= 120 LOC`).
- Zero external fonts, stylesheets, scripts, or images (works 100% offline inside Android WebView).
- Mobile-first emerald-500 (`#10B981`) aesthetic with dark-mode support (`prefers-color-scheme: dark`).
- Copy accurately covers both offline and temporary server HTTP errors (`"Unable to connect"`).
- Retry button calls `window.location.replace('https://voney-money-manager.vercel.app/')` and disables briefly (`aria-busy` / text swap) to prevent double-taps; also auto-retries when browser fires `window.addEventListener('online', ...)`.
- Contains `https://voney-money-manager.vercel.app/` strictly as the retry destination (no other `http://` / `https://` URLs).

### 5.3 `src/app/actions/transactions.ts` (`getTransactions`)
- Change `let { data, count, error } = await query;` -> `const { data, count, error } = await query;`.
- Delete lines `113–155` (the `if (error && (... "is_settled" ... "scope" ... "PGRST204" ... "42703"))` fallback query).
- Keep `if (error) throw error;` and `(data ?? []).map(normalizeAccountLabel)`.
- Reduces `src/app/actions/transactions.ts` by ~`43 LOC` (`460` -> `~417 LOC`).

---

## 6. Failure & Recovery Modes

- **Offline cold boot on Android:** Loads `capacitor-web/offline.html` from APK assets; reconnect triggers auto-redirect or user taps **Try Again** -> `window.location.replace('https://voney-money-manager.vercel.app/')`.
- **Temporary Vercel 502/503 HTTP error:** `BridgeWebViewClient.onReceivedHttpError` loads `offline.html`; user taps **Try Again** once Vercel recovers.
- **Unmigrated/broken DB column on `/transactions`:** `getTransactions` throws the real Supabase error loudly instead of masking it as `is_settled: true, scope: 'personal'`.
- **APK rollout requirement:** Android users receive `offline.html` + `errorPath` only after running `npx cap sync android` and rebuilding/installing the APK (`android/app/src/main/assets/public/` is untracked in git and populated by `cap sync`).

---

## 7. Acceptance Criteria & Non-Goals

**Acceptance Criteria:**
1. `capacitor.config.ts` sets `webDir: 'capacitor-web'`, `server.errorPath: 'offline.html'`, keeps `server.url` and `cleartext: false`, and removes the misleading `next export` claim.
2. `capacitor-web/offline.html` exists, is tracked (not gitignored), is self-contained (zero external asset URLs), covers both offline & HTTP errors, and retries via `window.location.replace('https://voney-money-manager.vercel.app/')`.
3. `src/app/actions/transactions.ts` contains zero `PGRST204` / `42703` / fallback query code in `getTransactions` and keeps `if (error) throw error;`.
4. `src/app/(auth)/login/page.tsx`, `scripts/seed-demo.ts`, and `scripts/copy-demo-account.ts` remain untouched (explicit decision `1 = C`).
5. `src/lib/__tests__/capacitor-offline-contract.test.ts` passes under `tsx --test`.
6. `npm run drift:check`, `npm test`, `npm run lint`, `npm run build:check`, and `npm run build` all pass.

**Non-Goals (Explicitly Excluded):**
- Removing or env-gating the Demo Account card on `/login` (`1 = C`).
- Rewriting Voney as a static `next export` SPA.
- Client optimistic float math (`P2-1`), `README.md` update (`P2-4`), or `audit-remaining-issues.md` cleanup outside recording `P2-2` status upon completion.
- Editing `next.config.ts`, `package.json`, `src/lib/db/schema.ts`, or `supabase/migrations/`.

---

## 8. Verification Checklist

- [x] `git check-ignore -v capacitor-web/offline.html` returns non-match (exit `1`)
- [x] `npm run drift:check` -> `✅ No drift detected. All invariants pass.`
- [x] `npm test` -> `0` failures (`capacitor-offline-contract.test.ts` passes; `3` env-gated skips in `rls.test.ts`)
- [x] `npm run lint` -> `0` errors
- [x] `npm run build:check` -> `0` errors
- [x] `npm run build` -> `exit 0`
- [ ] *(Android sync check, when rebuilding APK)* `npx cap sync android` copies `capacitor-web/offline.html` to `android/app/src/main/assets/public/offline.html`

