# Implementation Plan: User-Customizable Brand Color Theme (`0015`)

- **Date:** 2026-12-22
- **Status:** Implemented Locally (Pending Manual QA & Remote `db:migrate` for `0014`/`0015`)
- **ADR:** [ADR-0006](../../adr/0006-user-color-theme-persistence.md)
- **Spec:** [2026-12-22-user-color-theme-design.md](../specs/2026-12-22-user-color-theme-design.md)
- **Handover:** [2026-12-22-user-color-theme.md](../../handovers/2026-12-22-user-color-theme.md)

---

## Execution Rules
- Follow strict RED -> GREEN TDD per phase using `node:test` (`tsx --test`).
- Keep every new/extracted module and `src/app/layout.tsx` `<= 250 LOC` and register new modules in `scripts/drift-check.ts`.
- Never use `dangerouslySetInnerHTML`, `any`, `drizzle-kit push`, or raw `@/lib/db` in `src/app` / `src/components`.
- Do NOT run `npm run db:migrate` against remote Supabase without explicit user approval (note `0014` is also pending remote apply).

---

## Phase 1 — DB Migration & Validation SSOT

- [x] **1.1 (RED)** Create `src/lib/__tests__/theme-migration-contract.test.ts` (`<= 80 LOC`) asserting `supabase/migrations/0015_user_theme_config.sql`:
  - Uses `ADD COLUMN IF NOT EXISTS theme_config JSONB DEFAULT NULL` on `public.users`.
  - Adds `CHECK` constraint `users_theme_config_object_check` enforcing `NULL` or JSON object with `octet_length(theme_config::text) <= 512`.
  - Contains no `p_user_id`, no `DROP`, and does not modify `handle_new_user()`.
- [x] **1.2 (RED)** Create `src/lib/__tests__/theme-validation.test.ts` (`<= 100 LOC`) covering:
  - All 6 valid preset IDs (`emerald`, `ocean`, `indigo`, `sunset`, `violet`, `graphite`).
  - Lowercase hex normalization (`#00bc7d` -> `#00BC7D`), rejection of 3-digit `#fff`, missing `#`, non-hex `#ZZZZZZ`.
  - `parseThemeCookieValue()` returning `null` on corrupt JSON, unknown preset, or oversized string.
- [x] **1.3 (GREEN)** Create `supabase/migrations/0015_user_theme_config.sql`.
- [x] **1.4 (GREEN)** Create `src/lib/validations/theme.ts` (`<= 90 LOC`) exporting `THEME_PRESET_IDS`, `hexColorSchema`, `customThemeColorsSchema`, `themeConfigSchema`, `parseThemeCookieValue`, `serializeThemeCookieValue`, and canonical types (`ThemePresetId`, `CustomThemeColors`, `ThemeConfigRecord`).
- [x] **1.5 (GREEN)** Add `themeConfig: jsonb('theme_config').$type<ThemeConfigRecord | null>()` to `users` in `src/lib/db/schema.ts` (importing `jsonb` from `drizzle-orm/pg-core` and `ThemeConfigRecord` from `@/lib/validations/theme`).
- [x] **1.6 Verify Phase 1:** `npm test -- src/lib/__tests__/theme-migration-contract.test.ts src/lib/__tests__/theme-validation.test.ts`

---

## Phase 2 — Pure Theme Engine, Presets & CSS Tokens

- [x] **2.1 (RED)** Create `src/lib/__tests__/theme-color-math.test.ts` (`<= 120 LOC`) asserting:
  - `resolveThemeTokens(null)` and `resolveThemeTokens({ mode: 'preset', presetId: 'emerald', updatedAt: 0 })` return exact default Voney hexes (`#00BC7D`, `#00D492`, `#46ECD5`, `#6FF7CC`, `#44EBCF`, `#ADFA1F`, `#C8FF5A`, `#89F5A0`, `#37D8C5`, `#059669`).
  - `mixHex`, `getRelativeLuminance`, `getContrastRatio` return accurate values.
  - `resolveOnPrimary('#FDE047', '#FEF08A')` flips `color` to `#0F172A` with `isLowContrast: true`.
  - `resolveThemeTokens` for `mode: 'custom'` derives all 17 `--brand-*` tokens deterministically and `tokensToCssVars` emits only allowlisted `--brand-*` keys.
- [x] **2.2 (GREEN)** Create `src/lib/theme/presets.ts` (`<= 150 LOC`) containing `ResolvedThemeTokens`, `THEME_PRESETS` (6 presets), and `DEFAULT_THEME_PRESET_ID = 'emerald'`.
- [x] **2.3 (GREEN)** Create `src/lib/theme/color-math.ts` (`<= 140 LOC`) implementing pure hex math, WCAG contrast, `resolveOnPrimary`, `resolveThemeTokens`, and `tokensToCssVars`.
- [x] **2.4 (GREEN)** Update `src/app/globals.css`: add default `:root` `--brand-*` variables and `@theme inline` mappings (`--color-brand-primary`, `--color-brand-primary-hover`, `--color-brand-soft`, `--color-brand-soft-border`, `--color-brand-on-primary`, `--color-brand-grad-from`, `--color-brand-grad-via`, `--color-brand-grad-to`).
- [x] **2.5 Verify Phase 2:** `npm test -- src/lib/__tests__/theme-color-math.test.ts`

---

## Phase 3 — Local-First Storage, Server Action, Hooks & SSR Bootstrap

- [x] **3.1 (RED)** Create `src/lib/__tests__/theme-storage.test.ts` (`<= 180 LOC`) using injectable fake adapters covering:
  - Fresh device adopts `remoteTheme` (`null` -> default Emerald) and writes `dirty: false, ownerUserId: userA`.
  - Clean local cache adopts newer/different remote theme (including remote reset to `null`).
  - Dirty same-user entry keeps local theme and retries `persistRemote`; flips `dirty: false` only if latest `updatedAt` matches.
  - Rapid-tap race: older remote resolve does NOT clear `dirty` after a newer `updatedAt` save.
  - `ownerUserId` mismatch (`userA` dirty -> `userB` login with `remoteTheme: null`): never invokes `persistRemote` for User A's config; resets User B to default Emerald with `ownerUserId: userB`.
  - Logout leaves `localStorage` and cookie untouched.
  - Offline save (`isOnline: () => false`) and failed Server Action both apply tokens immediately and persist `dirty: true`.
  - Reset writes `config: null`, deletes cookie, and sends `persistRemote(null)`.
  - Corrupt `localStorage` JSON falls back cleanly without throwing.
- [x] **3.2 (GREEN)** Create `src/lib/theme/theme-storage.ts` (`<= 250 LOC`) with pure DI helpers + split browser facade `src/lib/theme/theme-browser.ts` (`<= 120 LOC`).
- [x] **3.3 (GREEN)** Create `src/lib/theme/server-theme.ts` (`<= 60 LOC`) exporting `THEME_COOKIE_NAME = 'voney_theme'`, `getCookieThemeConfig()`, and `getAuthenticatedThemeBootstrap()`.
- [x] **3.4 (GREEN)** Create `src/app/actions/theme.ts` (`<= 80 LOC`) exporting `updateThemePreference(input: ThemeConfigRecord | null)` on `@supabase/ssr` with Zod validation and `{ error }` check. Do **not** modify `src/app/actions/auth.ts` (`253 LOC`).
- [x] **3.5 (GREEN)** Create `src/lib/hooks/use-theme.ts` (`<= 80 LOC`) using `useSyncExternalStore` subscribed to `storage` and `voney:theme-updated` events; returns `{ config, tokens, isDirty, applyPreset, applyCustom, resetTheme }`.
- [x] **3.6 (GREEN)** Create `src/components/theme-sync-bridge.tsx` (`<= 80 LOC`, `'use client'`) mounted inside `src/app/(main)/layout.tsx`; runs `reconcileThemeOnBoot` and registers `online` retry listener (no synchronous `setState` in `useEffect`).
- [x] **3.7 (GREEN)** Update `src/app/layout.tsx` (`<= 90 LOC`): read `voney_theme` cookie via `getCookieThemeConfig()`, apply `style={tokensToCssVars(tokens) as React.CSSProperties}` on `<html>`, and implement `generateViewport()` returning `themeColor: tokens.metaColor` (verify with `npm run build` in Phase 5).
- [x] **3.8 (GREEN)** Update `src/app/(main)/layout.tsx` to load `getAuthenticatedThemeBootstrap()` and mount `<ThemeSyncBridge userId={...} remoteTheme={...} />`.
- [x] **3.9 Verify Phase 3:** `npm test -- src/lib/__tests__/theme-storage.test.ts`

---

## Phase 4 — Profile Theme Editor UI (Strangler Extraction)

- [x] **4.1** Create `src/components/theme-preview-card.tsx` (`<= 100 LOC`, `'use client'`) rendering a live mock hero balance card (`gradFrom`/`gradVia`/`gradTo` + `onPrimary`) and mini active bottom-nav icon tile (6-stop `conic-gradient` ring) strictly from `tokens: ResolvedThemeTokens`.
- [x] **4.2** Create `src/components/theme-editor-sheet.tsx` (`250 LOC`, `'use client'`) + extracted `src/components/theme-custom-controls.tsx` (`125 LOC`, `'use client'`) containing:
  - Header + `44x44px` close button.
  - `ThemePreviewCard` reflecting draft state.
  - 6-preset grid (`min-h-[44px]`, instant apply + persist on tap).
  - 3 custom pickers (`Primary`, `Gradient End`, `Glow Accent`) with `<input type="color">` + `#RRGGBB` text inputs, WCAG contrast warning badge when `isLowContrast`, and `Apply Custom Theme` button.
  - One-tap `Reset to Default` button (no confirmation modal) + non-blocking sync status text (*"Saved on this device — will sync when online."* / *"Theme reset to default"*).
- [x] **4.3** Update `src/components/profile-client.tsx` (minimal diff — add `Palette` row trigger + 3 swatch dots + `<ThemeEditorSheet>` mount; do not refactor unrelated sections):
  - Swap profile hero avatar circle gradient (`from-emerald-500 to-emerald-500`) to `bg-brand-primary text-brand-on-primary ring-4 ring-brand-soft`.
- [x] **4.4 Verify Phase 4:** `npm run build:check && npm run lint`

---

## Phase 5 — Brand Surface Wiring, Drift Registration & Final Verification

- [x] **5.1 Hero cards & CTAs** (replace hardcoded hero gradients & `text-white`/`text-emerald-100` inside hero containers with `bg-gradient-to-br from-brand-grad-from via-brand-grad-via to-brand-grad-to text-brand-on-primary`, keeping semantic income/expense/status indicators untouched):
  - `src/components/balance-card.tsx` (gradient + Hide button ink only; keep `bg-emerald-300` income dot & `bg-red-400` expense dot fixed).
  - `src/components/accounts-client.tsx` (top summary hero card gradient only).
  - `src/components/recurring-bills-client.tsx` (header summary card gradient & eyebrow/subtitle ink).
  - `src/components/financial-health-card.tsx` (header icon badge, `Insights` link, score banner gradient, `Save Target` and `Close Insights` primary CTAs only; keep savings/income bars & `ratingColor` fixed).
- [x] **5.2 Bottom nav (`src/components/bottom-nav.tsx`):**
  - Replace hardcoded `conic-gradient(...)` stops with `var(--brand-glow-1)` .. `var(--brand-glow-6)`.
  - Swap active icon/label and `+` button to `text-brand-primary`, `bg-brand-primary text-brand-on-primary`, and `bg-brand-soft text-brand-primary`.
- [x] **5.3 SVG charts & gauges** (read `const { tokens } = useTheme()` so animated `<stop>` colors & filters react live without reload):
  - `src/components/budget-summary-gauge.tsx` (healthy `budget-gauge-glow` stops & `floodColor`; keep warning amber / danger red fixed).
  - `src/components/spending-trend-chart.tsx` (area gradient, animated stroke stops, `neon-glow` floodColor, `Today` reference line/label, tooltip cursor, `activeDot` fill).
  - `src/components/budget-chart.tsx` (`actual` line stroke + `activeDot.fill` use `tokens.primary`; keep `recommended` `#10B981` and `projected` `#F59E0B` fixed).
- [x] **5.4 Chrome & auth pages (keeping device last theme on logout):**
  - `src/components/dashboard-client.tsx` (profile avatar circle line 478 only; keep status/budget bars fixed).
  - `src/components/pwa-provider.tsx` (install banner icon tile & `Install App` button only; keep sync toast fixed green).
  - `src/app/(auth)/login/page.tsx`, `signup/page.tsx`, `forgot-password/page.tsx`, `reset-password/page.tsx` (logo badge, input focus ring, primary submit button, secondary brand links; keep Demo Account checkmarks fixed green).
- [x] **5.5 Register new modules in `scripts/drift-check.ts` (`hardFail: true`):**
  - `src/lib/validations/theme.ts`, `src/lib/theme/presets.ts`, `src/lib/theme/color-math.ts`, `src/lib/theme/theme-storage.ts`, `src/lib/theme/theme-browser.ts`, `src/lib/theme/server-theme.ts`, `src/app/actions/theme.ts`, `src/lib/hooks/use-theme.ts`, `src/components/theme-sync-bridge.tsx`, `src/components/theme-preview-card.tsx`, `src/components/theme-custom-controls.tsx`, `src/components/theme-editor-sheet.tsx`.
- [x] **5.6 Final Verification Gates (ALL required):**
  - `npm run drift:check` -> `No drift detected`
  - `npm test` -> `fail 0` (explicitly report any env-gated `rls.test.ts` skips)
  - `npm run lint` -> 0 errors
  - `npm run build:check` -> 0 errors
  - `npm run build` -> clean Next.js 16 production build (confirms `generateViewport` + `cookies()` compatibility; if `generateViewport` hits a Next.js constraint, keep static default `viewport.themeColor` and update `<meta name="theme-color">` client-side in `ThemeSyncBridge`).
- [ ] **5.7 Manual QA & Handoff:**
  - Online preset switch + hard refresh (zero flash), custom bright yellow (`#FDE047`) auto dark ink + warning, offline preset switch -> reconnect sync, logout -> `/login` retains last theme -> login as User B (`theme_config = NULL`) resets cleanly.
  - Update `docs/SESSION_STATE.md` and `CHANGELOG.md`.


