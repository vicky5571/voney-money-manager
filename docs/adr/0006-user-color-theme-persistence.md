# ADR-0006: User-Customizable Brand Color Theme with Local-First Cache & DB Sync (`0015`)

- **Date:** 2026-12-22
- **Status:** Implemented Locally (`0015` pending remote `db:migrate` & manual QA)
- **Related Spec:** [2026-12-22-user-color-theme-design.md](../superpowers/specs/2026-12-22-user-color-theme-design.md)
- **Related Plan:** [2026-12-22-user-color-theme.md](../superpowers/plans/2026-12-22-user-color-theme.md)
- **Related Handover:** [2026-12-22-user-color-theme.md](../handovers/2026-12-22-user-color-theme.md)

---

## 1. Context & Operational Problem

Voney currently hardcodes its emerald/teal/cyber-mint/neon-lime visual identity across three disconnected layers:

1. **CSS Tokens (`src/app/globals.css`):** `--primary: #00c48c`, `--primary-light: #44ebcf`, and `--primary-dark: #00a877` exist, but most components bypass them in favor of literal Tailwind v4 palette utilities (`246` `emerald-*` / `teal-*` matches across `29` files).
2. **Hero Gradients & Glow Surfaces:** Hardcoded Tailwind/CSS/SVG color stops live inside `src/components/balance-card.tsx:58` (`from-emerald-500 via-emerald-400 to-teal-300`), `src/components/accounts-client.tsx:468`, `src/components/bottom-nav.tsx:115` (`conic-gradient` with `#6FF7CC`, `#44EBCF`, `#ADFA1F`, `#C8FF5A`, `#89F5A0`, `#37D8C5`), `src/components/budget-summary-gauge.tsx:49-118`, `src/components/spending-trend-chart.tsx:86-177`, and `src/components/budget-chart.tsx:121-148`, plus static `themeColor: "#059669"` in `src/app/layout.tsx:44` and `src/app/manifest.ts:12`.
3. **Profile God File & Repo Constraints:** `src/components/profile-client.tsx` is `660 LOC` (must use Strangler Pattern modules `<= 250 LOC`), `src/app/layout.tsx` is a `hardFail: true` `<= 250 LOC` coordinator (`scripts/drift-check.ts`), and `dangerouslySetInnerHTML` is strictly forbidden (`scripts/drift-check.ts` fails on any match), so an inline `<script>` reading `localStorage` before first paint is prohibited.

For Voney's personal/family users (`docs/business-context.md`), theme changes need to feel instant, work offline (PWA and Capacitor 8 Android APK), avoid a flash of default green on SSR load, stay synchronized across a user's devices, support both curated presets and custom hex overrides with a one-tap Reset to Default, preserve semantic green for income/healthy-score indicators, and keep the device's last theme on unauthenticated auth pages (`/login`, `/signup`).

---

## 2. Options Considered & Trade-Off Matrix

### Option A — Device-Local Only (`localStorage` + Cookie Mirror) + Curated Presets
- Store a preset ID locally in `localStorage` and mirror to a non-`HttpOnly` cookie so SSR `layout.tsx` paints the theme without `dangerouslySetInnerHTML`.
- *Pros:* Zero DB migration, zero deploy ordering coupling, guaranteed accessible contrast, simplest rollback.
- *Cons:* Does not sync across browser / PWA / Android APK; offers no custom hex overrides.

### Option B — Supabase `auth.users.user_metadata` + Local Cache (`localStorage` + Cookie)
- Persist preset + custom hex overrides in `auth.users.user_metadata` via `supabase.auth.updateUser(...)`, mirrored locally.
- *Pros:* Zero SQL migration; returned inside existing `supabase.auth.getUser()` call.
- *Cons:* Bloats the Supabase JWT cookie payload with custom hex JSON on every HTTP request; bypasses typed `public.users` schema (`src/lib/db/schema.ts`); harder to validate/constrain with SQL `CHECK` constraints.

### Option C — Hybrid Local-First Cache + `public.users.theme_config` Migration (`0015`, Chosen)
- Add a nullable `theme_config JSONB DEFAULT NULL` column on `public.users` (with a SQL `CHECK` constraint ensuring `NULL` or a JSON object; `NULL` = default Emerald theme) and synchronize it in `src/lib/db/schema.ts`.
- Combine **curated presets + custom hex overrides** (Zod-validated), scoped strictly to **brand surfaces** (preserving fixed semantic green for income/healthy-score indicators).
- Maintain a **3-layer local-first stack**: `localStorage` (`{ config, updatedAt, dirty, ownerUserId }`) for instant offline edits & pending-sync retry, a non-`HttpOnly` cookie (`voney_theme`) for zero-flash SSR in `layout.tsx` without `dangerouslySetInnerHTML`, and `public.users.theme_config` via `@supabase/ssr` Server Action (existing `users` RLS `auth.uid() = id`).
- Retain the cookie/`localStorage` visual value on logout so `/login` and `/signup` display the device's last theme, while isolating account ownership via `ownerUserId` on next login so User A's unsynced or saved theme never overwrites User B's account.
- *Pros:* Cross-device consistency without bloating JWT cookies; offline-resilient; zero-flash SSR without `dangerouslySetInnerHTML`; typed SSOT schema; zero impact on `handle_new_user()` or existing rows (`NULL` defaults cleanly).
- *Cons:* Requires additive migration `0015` (applied before or alongside app deploy; note `0014` is pending remote apply); custom hex overrides require contrast guidance/clamping and strict Zod sanitization before injecting into CSS variables/SVG attributes; root `layout.tsx` reading `cookies()` keeps routes dynamically rendered (already the case behind `src/proxy.ts`).

| Dimension | Option A (Local Presets Only) | Option B (`user_metadata` + Local) | Option C (`public.users` + Local — Chosen) |
| :--- | :--- | :--- | :--- |
| **Operational Continuity / Rollback** | Highest (no migration) | High (no migration; JWT bloat) | High (nullable `0015` column; revert ignores column) |
| **Complexity & Migration Risk** | Low | Low–Moderate | Moderate (`0015` + `ownerUserId` sync logic) |
| **Cross-Device Sync & Auth Payload** | None (device-local) | Synced, inflates JWT cookie | Synced, zero JWT overhead |
| **SSR First Paint (No `dangerouslySetInnerHTML`)** | Zero flash (cookie) | Zero flash (cookie) | Zero flash (cookie + DB fallback) |
| **Offline & Shared-Device Safety** | Offline-safe; no account sync | Needs `dirty` flag + owner guard | Offline-safe with `dirty` + `ownerUserId` isolation |

---

## 3. Decision & Architectural Invariants

**Chosen:** **Option C** (Hybrid local-first cache + `public.users.theme_config` via migration `0015`, curated presets + custom hex overrides, brand surfaces only, fixed semantic green, device's last theme retained on auth pages).

This establishes the following architectural invariants:

1. **Additive, zero-backfill SQL migration (`0015`):** Add nullable `theme_config JSONB DEFAULT NULL` (plus object/size `CHECK` constraint) to `public.users`, relying on the existing `Users can view/update their own profile` RLS policy (`auth.uid() = id`). Synchronize `src/lib/db/schema.ts` manually; do not modify `handle_new_user()` or run `drizzle-kit push`.
2. **Use `@supabase/ssr` for theme persistence:** Single-row `users` reads/writes stay on `@supabase/ssr` (matching `updateUserProfile` in `src/app/actions/auth.ts` and `ADR-0002`), never raw `db` or Drizzle cold starts for a preference field.
3. **Zero-flash SSR without `dangerouslySetInnerHTML`:** Read the non-`HttpOnly` `voney_theme` cookie inside `src/app/layout.tsx` via `cookies()` from `next/headers`, validate strictly with Zod, and apply safe CSS variables on `<html>` (keeping `layout.tsx <= 250 LOC`). Never inject raw user strings into CSS or inline scripts.
4. **Cross-account isolation when retaining device theme on logout:** Do **not** wipe the visual theme on logout so `/login` and `/signup` display the device's last theme. Store `{ config, updatedAt, dirty, ownerUserId }` in `localStorage`; never sync a `dirty: true` record unless `ownerUserId === currentUser.id`, and reconcile to the authenticated user's remote `theme_config` (or default Emerald if `NULL`) upon login.
5. **Brand surfaces vs. semantic finance colors:** Theme CSS variables drive only brand surfaces (hero card gradients, active bottom-nav spinning glow ring, spending-trend/budget-gauge glow & chart strokes, primary buttons/active rings, avatar hero accents). Fixed emerald/red/amber semantics for income, expense, and `ratingColor` remain untouched.
6. **Strangler Pattern & React 19 compliance:** Extract theme presets, Zod schema, CSS var resolver, storage/sync helpers, and the Profile Theme Editor UI into new `<= 250 LOC` modules (keeping `profile-client.tsx` from growing), using `useSyncExternalStore` for `localStorage` reactivity (no synchronous `setState` inside `useEffect`).

---

## 4. Consequences & Rollout Constraints

- **Migration Ordering:** Apply `0015` (additive nullable column) **before** or alongside deploying the updated app bundle. Existing app versions ignore the new column, making rollout safe and rollback clean. Note: `0014` (`create_transfer` idempotency guard) is still pending remote `db:migrate` and must be accounted for in deployment sequencing.
- **Static Build-Time Artifacts:** `src/app/manifest.ts` (`theme_color: '#059669'`) and `capacitor-web/offline.html` remain static default Emerald. Dynamic `<meta name="theme-color">` updates in browser/PWA/WebView runtime when the theme changes.
- **Shared Auth-Page Tradeoff:** Because `/login` and `/signup` intentionally keep the device's last theme, a shared family device shows the previous signed-out user's accent color until the next user signs in.
- **Accepted Maintenance Cost:** Only brand surfaces are tokenized initially; migrating the remaining non-brand `emerald-*`/`teal-*` usages or toggling income semantic colors is deferred.



