# Handover: `P2-2` Legacy Fallback Removal & Capacitor Offline Error Screen

- **Date:** 2026-12-22
- **Status:** Implemented Locally
- **Spec:** [2026-12-22-p2-2-fallback-cleanup-capacitor-offline-design.md](../superpowers/specs/2026-12-22-p2-2-fallback-cleanup-capacitor-offline-design.md)
- **Plan:** [2026-12-22-p2-2-fallback-cleanup-capacitor-offline.md](../superpowers/plans/2026-12-22-p2-2-fallback-cleanup-capacitor-offline.md)
- **Audit Item:** [audit-remaining-issues.md](../audit-remaining-issues.md) (`P2-2`)
- **Decisions:** `1 = C` (keep Demo Account card as-is), `2 = A` (`capacitor-web/offline.html` + `server.errorPath`), `3 = just P2-2`.

---

## 1. Exact File Inventory & Purpose

### Create
- `capacitor-web/offline.html` — Tracked, self-contained HTML/CSS/JS fallback screen loaded by Capacitor WebView on offline cold boot or main-frame HTTP error (replaces nonexistent gitignored `/out/`).
- `src/lib/__tests__/capacitor-offline-contract.test.ts` — Fast `node:test` contract suite locking `capacitor.config.ts`, `capacitor-web/offline.html`, and `getTransactions` cleanup.

### Modify
- `capacitor.config.ts` — Change `webDir` to `'capacitor-web'`, add `server.errorPath: 'offline.html'`, replace misleading `next export` comment.
- `src/app/actions/transactions.ts` — Delete obsolete `is_settled` / `scope` fallback (`lines 113–155`) in `getTransactions` and switch `let` to `const`.

---

## 2. Exact Current Code Snippets (Verbatim)

### `capacitor.config.ts:1-19`
```ts
import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.voney.twa',
  appName: 'Voney',
  webDir: 'out',
  // Keep SSR on Vercel — Capacitor loads live URL. No local `out` needed yet.
  // Later switch to `next export` + webDir bundle for full offline.
  server: {
    url: 'https://voney-money-manager.vercel.app',
    cleartext: false,
  },
  plugins: {
    SplashScreen: { launchShowDuration: 300, backgroundColor: '#FFFFFF' },
    PushNotifications: { presentationOptions: ['badge', 'sound', 'alert'] },
  },
};

export default config;
```

### `src/app/actions/transactions.ts:112-157`
```ts
  let { data, count, error } = await query;
  if (error && (error.message?.includes("is_settled") || error.message?.includes("scope") || error.code === "PGRST204" || error.code === "42703")) {
    let fallbackQuery = supabase
      .from("transactions")
      .select(
        `
        id, type, amount, note, transaction_date, created_at,
        categories ( id, name, icon, color ),
        accounts ( id, name )
      `,
        { count: "exact" },
      )
      .eq("user_id", user.id)
      .is("deleted_at", null)
      .order("transaction_date", { ascending: false })
      .order("created_at", { ascending: false })
      .range((page - 1) * limit, page * limit - 1);

    if (type) fallbackQuery = fallbackQuery.eq("type", type);
    if (safeSearch) fallbackQuery = fallbackQuery.ilike("note", `%${safeSearch}%`);
    if (month && year) {
      const { startDate, endDate } = getJakartaMonthRange(month, year);
      fallbackQuery = fallbackQuery
        .gte("transaction_date", startDate)
        .lte("transaction_date", endDate);
    }
    const fallbackResult = await fallbackQuery;
    if (!fallbackResult.error) {
      data = (fallbackResult.data ?? []).map((row) => {
        const cat = row.categories as Record<string, unknown> | Record<string, unknown>[] | null;
        return {
          ...row,
          is_settled: true,
          categories: Array.isArray(cat)
            ? cat.map((c) => ({ ...c, scope: "personal" }))
            : cat && typeof cat === "object"
            ? { ...cat, scope: "personal" }
            : null,
        };
      }) as typeof data;
      count = fallbackResult.count;
      error = null;
    }
  }
  if (error) throw error;
```

---

## 3. Exact Change Instructions (Delete / Add Summary)

Full copy-ready code lives in [2026-12-22-p2-2-fallback-cleanup-capacitor-offline.md](../superpowers/plans/2026-12-22-p2-2-fallback-cleanup-capacitor-offline.md) (`Tasks 1–3`). Summary:

1. **Create `capacitor-web/offline.html`** (self-contained HTML/CSS/JS; retries `https://voney-money-manager.vercel.app/` via `window.location.replace(...)` on button click or `online` event).
2. **Modify `capacitor.config.ts`:** `webDir: 'capacitor-web'`, add `errorPath: 'offline.html'` under `server`, fix misleading `next export` comment.
3. **Delete from `src/app/actions/transactions.ts`:** Remove lines `113–155` fallback query block; change `let { data, count, error }` to `const { data, count, error }`; keep `if (error) throw error;`.
4. **Add `src/lib/__tests__/capacitor-offline-contract.test.ts`:** Lock all 3 invariants above.

---

## 4. Explicit "Do Not Touch" List

| Path | Reason |
| :--- | :--- |
| `src/app/(auth)/login/page.tsx` | User explicitly chose `1 = C` (keep public Demo Account card as-is). |
| `scripts/seed-demo.ts`, `scripts/copy-demo-account.ts` | Supports the intentionally retained demo account. |
| `out/` | Gitignored by `.gitignore:40` — use tracked `capacitor-web/` instead. |
| `src/lib/store/optimistic-reducers.ts` | `P2-1` client float math is explicitly excluded (`3 = just P2-2`). |
| `README.md` | `P2-4` stale docs update is explicitly excluded (`3 = just P2-2`). |
| `next.config.ts`, `package.json`, `src/lib/db/schema.ts`, `supabase/migrations/` | No build config, dependency, schema, or SQL changes needed. |
| `android/app/src/main/assets/public/` | Untracked generated dir populated by `npx cap sync android`. |

---

## 5. Numbered Execution Order

1. **Task 1 (Contract test + offline screen + Capacitor config):** Write `capacitor-offline-contract.test.ts` (RED) → create `capacitor-web/offline.html` + update `capacitor.config.ts`.
2. **Task 2 (Fallback removal):** Remove `lines 113–155` from `src/app/actions/transactions.ts` → verify `capacitor-offline-contract.test.ts` passes (`3` passed, `0` failed, GREEN).
3. **Task 3 (Gates + docs):** Run `git check-ignore -v capacitor-web/offline.html`, `npm run drift:check`, `npm test`, `npm run lint`, `npm run build:check`, `npm run build`; update `SESSION_STATE.md` / `audit-remaining-issues.md` / `CHANGELOG.md`; commit with `Spec:` and `Plan:` trailers. *(Run `npx cap sync android` + rebuild APK when shipping the Android wrapper.)*

---

## 6. Acceptance Criteria Checklist

- [x] `git check-ignore -v capacitor-web/offline.html` exits `1` (tracked, not ignored).
- [x] `capacitor.config.ts` uses `webDir: 'capacitor-web'`, `server.errorPath: 'offline.html'`, keeps `server.url` and `cleartext: false`, and drops the misleading `next export` claim.
- [x] `capacitor-web/offline.html` has zero external asset URLs, covers both offline & HTTP errors, and retries `https://voney-money-manager.vercel.app/` via `window.location.replace(...)` (not `reload()`).
- [x] `src/app/actions/transactions.ts` `getTransactions` has zero `PGRST204` / `42703` / `fallbackQuery` code and keeps `if (error) throw error;`.
- [x] Zero edits in any file on the "Do Not Touch" list (`login/page.tsx`, `seed-demo.ts`, `copy-demo-account.ts`, `optimistic-reducers.ts`, `README.md`, `next.config.ts`, `package.json`, `schema.ts`, `migrations/`).
- [x] `npm run drift:check`, `npm test` (`0` fail), `npm run lint` (`0` errors), `npm run build:check` (`0` errors), and `npm run build` (`exit 0`) all pass.

