# Execution Handover: User-Customizable Brand Color Theme (`0015`)

- **Date:** 2026-12-22
- **Status:** Ready for Implementation (Zero Code Written in Planning Session)
- **ADR:** [ADR-0006](../adr/0006-user-color-theme-persistence.md)
- **Spec:** [2026-12-22-user-color-theme-design.md](../superpowers/specs/2026-12-22-user-color-theme-design.md)
- **Plan:** [2026-12-22-user-color-theme.md](../superpowers/plans/2026-12-22-user-color-theme.md)

---

## 1. Exact File Map

### New Files to Create
| Path | Purpose | Max LOC |
| :--- | :--- | :--- |
| `supabase/migrations/0015_user_theme_config.sql` | Additive nullable `theme_config JSONB` column + `CHECK` constraint on `public.users`. | 40 |
| `src/lib/validations/theme.ts` | SSOT Zod schemas (`themeConfigSchema`, `hexColorSchema`), cookie serialize/parse, types. | 90 |
| `src/lib/theme/presets.ts` | 6 curated presets (`emerald` default matching current Voney hexes) & `ResolvedThemeTokens`. | 150 |
| `src/lib/theme/color-math.ts` | Hex mixing, WCAG luminance/contrast, `resolveOnPrimary`, `resolveThemeTokens`, `tokensToCssVars`. | 140 |
| `src/lib/theme/theme-storage.ts` | DI local-first cache (`localStorage`, cookie, `ownerUserId` isolation, `dirty` sync retry, reset). | 190 |
| `src/lib/theme/server-theme.ts` | SSR helpers (`getCookieThemeConfig()`, `getAuthenticatedThemeBootstrap()` via `@supabase/ssr`). | 60 |
| `src/app/actions/theme.ts` | `updateThemePreference(input)` Server Action on `@supabase/ssr` with Zod validation. | 80 |
| `src/lib/hooks/use-theme.ts` | `useSyncExternalStore` hook subscribed to `storage` & `voney:theme-updated`. | 80 |
| `src/components/theme-sync-bridge.tsx` | Client bridge reconciling remote/local theme on `(main)` mount + `online` retry listener. | 80 |
| `src/components/theme-preview-card.tsx` | Live mock balance card + mini active bottom-nav glow ring preview inside sheet. | 100 |
| `src/components/theme-editor-sheet.tsx` | Modal/bottom-sheet with presets, 3 custom pickers, contrast warning, Apply, Reset to Default. | 230 |
| `src/lib/__tests__/theme-migration-contract.test.ts` | Static SQL contract test for `0015_user_theme_config.sql`. | 80 |
| `src/lib/__tests__/theme-validation.test.ts` | Zod schema & cookie parse unit tests. | 100 |
| `src/lib/__tests__/theme-color-math.test.ts` | Default exact-match, mix, contrast auto-flip & custom derivation unit tests. | 120 |
| `src/lib/__tests__/theme-storage.test.ts` | DI tests for boot reconciliation, `ownerUserId` isolation, offline/error retry, rapid-tap race. | 180 |

### Existing Files to Modify
| Path | Purpose of Change |
| :--- | :--- |
| `src/lib/db/schema.ts` | Add `themeConfig` JSONB column on `users` table (lines 8–13). |
| `src/app/globals.css` | Add `:root` `--brand-*` defaults + `@theme inline` `--color-brand-*` aliases. |
| `src/app/layout.tsx` | Read `voney_theme` cookie on SSR; apply `tokensToCssVars` on `<html>`; dynamic `generateViewport()`. |
| `src/app/(main)/layout.tsx` | Call `getAuthenticatedThemeBootstrap()` and mount `<ThemeSyncBridge />`. |
| `src/components/profile-client.tsx` | Add `Color Theme` row trigger + `<ThemeEditorSheet />`; swap avatar gradient to brand token. |
| `src/components/balance-card.tsx` | Swap hero gradient + Hide button ink to brand tokens (keep income/expense dots fixed). |
| `src/components/accounts-client.tsx` | Swap top summary card gradient (line 468) to brand tokens. |
| `src/components/recurring-bills-client.tsx` | Swap header summary card gradient/eyebrow (lines 219–229) to brand tokens. |
| `src/components/financial-health-card.tsx` | Swap header badge, `Insights`, score banner & modal primary buttons only. |
| `src/components/bottom-nav.tsx` | Swap conic ring stops to `var(--brand-glow-1..6)` + active icon/label/`+` button tokens. |
| `src/components/budget-summary-gauge.tsx` | Drive healthy SVG gradient stops & `floodColor` from `useTheme().tokens`. |
| `src/components/spending-trend-chart.tsx` | Drive area gradient, animated stroke, `floodColor`, reference line, cursor, dot from `useTheme().tokens`. |
| `src/components/budget-chart.tsx` | Drive `actual` line stroke & `activeDot.fill` from `useTheme().tokens.primary`. |
| `src/components/dashboard-client.tsx` | Swap profile avatar circle (line 478) only. |
| `src/components/pwa-provider.tsx` | Swap install banner icon tile & `Install App` button only (lines 212 & 254). |
| `src/app/(auth)/login/page.tsx` | Swap logo badge, focus rings, submit button, `Forgot password?` / `Sign up` links. |
| `src/app/(auth)/signup/page.tsx` | Swap logo badge, focus rings, submit button, `Log in` link. |
| `src/app/(auth)/forgot-password/page.tsx` | Swap logo badge, focus ring, submit button, secondary brand links. |
| `src/app/(auth)/reset-password/page.tsx` | Swap logo badge, spinner, submit/request link buttons, focus rings. |
| `scripts/drift-check.ts` | Register all 10 new runtime modules (`hardFail: true`) in `COORDINATOR_FILES`. |

---

## 2. Explicit Do-Not-Touch List

| File / Area | Reason |
| :--- | :--- |
| `src/app/actions/auth.ts` | Already `253 LOC`; theme mutations live in `src/app/actions/theme.ts` and logout must **not** clear `voney_theme`. |
| `src/lib/financial-health.ts` | Semantic `ratingColor` (`#10B981`, etc.) stays fixed green/amber/red per user decision. |
| `src/constants/categories.ts` | Category colors are domain data, not brand theme tokens. |
| `src/app/manifest.ts` & `capacitor-web/offline.html` | Static build-time / offline wrapper assets stay default Emerald. |
| `public/sw.js` | Static-asset-only cache; never cache SSR HTML or user theme payloads. |
| `supabase/migrations/0001`–`0014` | Immutable applied/pending migrations; never edit `0001_initial_schema.sql` (`handle_new_user()` unchanged). |
| `src/lib/offline-sync/*` | Keep theme sync separate from the transaction/transfer offline queue. |
| `src/app/(auth)/login/page.tsx` Demo Account card (`lines 200+`) | Keep confirmation checkmarks fixed green and demo credentials untouched (`P2-2` decision `1 = C`). |
| Unrelated sections of `profile-client.tsx`, `dashboard-client.tsx`, `accounts-client.tsx` | Avoid mixing unrelated god-file refactors into this feature. |

---

## 3. Exact Current Snippets & Change Instructions

### 3.1 `src/lib/db/schema.ts` (lines 1–13)
Current:
```ts
import { pgTable, uuid, text, timestamp, decimal, integer, boolean, date, index } from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';

/**
 * Users Table
 * Stores application user profiles synced with authentication.
 */
export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
```
Change:
- Import `jsonb` from `drizzle-orm/pg-core` and `type ThemeConfigRecord` from `@/lib/validations/theme`.
- Add `themeConfig: jsonb('theme_config').$type<ThemeConfigRecord | null>(),` inside `users`.

### 3.2 `src/app/layout.tsx` (lines 39–55)
Current:
```tsx
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
  themeColor: "#059669",
  interactiveWidget: "resizes-content",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
```
Change:
- Replace static `export const viewport` with `export async function generateViewport(): Promise<Viewport>` reading `await getCookieThemeConfig()` and setting `themeColor: resolveThemeTokens(config).metaColor`.
- Make `RootLayout` `async`, read `config = await getCookieThemeConfig()`, compute `cssVars = tokensToCssVars(resolveThemeTokens(config))`, and pass `style={cssVars as React.CSSProperties}` onto `<html>`.
- **Fallback rule:** If `npm run build` flags `generateViewport` reading `cookies()`, keep static `viewport.themeColor: "#059669"` and update `<meta name="theme-color">` client-side inside `ThemeSyncBridge` (`applyThemeToDocument`).

### 3.3 `src/app/(main)/layout.tsx` (lines 1–15)
Current:
```tsx
import { BottomNav } from "@/components/bottom-nav";

export default function MainLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-col min-h-dvh mx-auto w-full max-w-[430px] bg-background pt-[env(safe-area-inset-top,0px)]">
      {/* Main content area — scrollable, with bottom padding for nav */}
      <main className="flex-1 overflow-y-auto pb-24">
        {children}
      </main>

      {/* Fixed bottom navigation */}
      <BottomNav />
    </div>
  );
}
```
Change:
- Make `MainLayout` `async`, call `const bootstrap = await getAuthenticatedThemeBootstrap();`.
- Render `{bootstrap && <ThemeSyncBridge userId={bootstrap.userId} remoteTheme={bootstrap.remoteTheme} />}` inside the wrapper div.

### 3.4 `src/components/balance-card.tsx` (lines 58 & 86–98)
Current:
```tsx
    <div className="relative w-full max-w-full overflow-hidden bg-gradient-to-br from-emerald-500 via-emerald-400 to-teal-300 rounded-3xl p-5 sm:p-6 text-white shadow-md">
```
Change:
- Replace `from-emerald-500 via-emerald-400 to-teal-300` with `from-brand-grad-from via-brand-grad-via to-brand-grad-to` and `text-white` with `text-brand-on-primary`.
- Replace `text-emerald-100` on lines 86 and 93 with `text-brand-on-primary/85` (and `text-white/90` / `text-white/85` / `text-white` in the header badge & pill labels with `text-brand-on-primary/90` / `text-brand-on-primary/85` / `text-brand-on-primary`). Keep the `bg-emerald-300` income dot and `bg-red-400` expense dot **unchanged**.

### 3.5 `src/components/accounts-client.tsx` (line 468)
Current:
```tsx
      <div className="relative overflow-hidden bg-gradient-to-br from-emerald-500 via-emerald-400 to-teal-300 text-white rounded-3xl p-6 shadow-md">
```
Change:
- Replace gradient with `from-brand-grad-from via-brand-grad-via to-brand-grad-to text-brand-on-primary` (and update inner hero text classes if hardcoded `text-white` / `text-emerald-100` to `text-brand-on-primary`).

### 3.6 `src/components/recurring-bills-client.tsx` (lines 219–229)
Current:
```tsx
      <div className="bg-gradient-to-br from-emerald-500 to-emerald-500 rounded-3xl p-6 text-white shadow-md space-y-3">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold uppercase tracking-wider text-emerald-200">
            Recurring Bills & Subs
          </span>
          <span className="text-xs px-2.5 py-0.5 rounded-full bg-white/20 text-white font-bold backdrop-blur-sm">
            {bills.filter((b) => b.is_active).length} Active
          </span>
        </div>
        <div>
          <p className="text-xs text-emerald-100 font-medium">
```
Change:
- Replace hero gradient with `from-brand-grad-from via-brand-grad-via to-brand-grad-to text-brand-on-primary`, `text-emerald-200` / `text-emerald-100` / badge `text-white` with `text-brand-on-primary/80` / `text-brand-on-primary/85` / `text-brand-on-primary`.

### 3.7 `src/components/bottom-nav.tsx` (lines 68–73, 111–116, 150–170)
Current:
```tsx
                  isActive
                    ? "text-emerald-500"
                    : "text-gray-400 hover:text-gray-600",
```
```tsx
                        style={{
                          background:
                            "conic-gradient(from 220deg, #6FF7CC 0%, #44EBCF 16%, #ADFA1F 33%, #C8FF5A 50%, #89F5A0 66%, #37D8C5 82%, #6FF7CC 100%)",
                        }}
```
```tsx
                        isActive
                          ? "bg-emerald-500 text-white shadow-xs"
                          : "bg-emerald-50 text-emerald-500",
```
```tsx
                          isActive
                            ? "font-bold text-emerald-500"
                            : "font-medium text-gray-500",
```
Change:
- Replace `text-emerald-500` with `text-brand-primary`.
- Replace `conic-gradient` hex stops with `var(--brand-glow-1) 0%, var(--brand-glow-2) 16%, var(--brand-glow-3) 33%, var(--brand-glow-4) 50%, var(--brand-glow-5) 66%, var(--brand-glow-6) 82%, var(--brand-glow-1) 100%`.
- Replace `+` button classes with `bg-brand-primary text-brand-on-primary shadow-xs` / `bg-brand-soft text-brand-primary`.

### 3.8 `src/components/budget-summary-gauge.tsx`, `spending-trend-chart.tsx`, `budget-chart.tsx`
- Import `{ useTheme } from "@/lib/hooks/use-theme"` and read `const { tokens } = useTheme();`.
- `budget-summary-gauge.tsx` (lines 51–71, 117): replace `#44EBCF`, `#ADFA1F`, `#6FF7CC`, `#37D8C5` with `tokens.glow2`, `tokens.glow3`, `tokens.glow1`, `tokens.glow6`; `floodColor` healthy branch uses `tokens.glow2`. Leave `#F59E0B`/`#FBBF24`/`#EF4444`/`#F87171` fixed.
- `spending-trend-chart.tsx` (lines 66, 86–177): replace `#44EBCF` / `#059669` / `#ADFA1F` / `#6FF7CC` / `#37D8C5` / `#6EE7B7` / `#A7F3D0` with `tokens.glow2`, `tokens.areaMid`, `tokens.glow3`, `tokens.glow1`, `tokens.glow6`, `tokens.ringRef`, `tokens.ringCursor`, `tokens.metaColor`, and active toggle pill `text-brand-primary`.
- `budget-chart.tsx` (lines 145–148): replace `actual` line `stroke="#10B981"` and `activeDot.fill: '#10B981'` with `tokens.primary`. Leave `recommended` (`#10B981`) and `projected` (`#F59E0B`) fixed.

### 3.9 `src/components/dashboard-client.tsx` (line 478) & `src/components/profile-client.tsx` (line 203 & Security card)
Current (`dashboard-client.tsx:478`):
```tsx
            className="min-w-[44px] min-h-[44px] w-11 h-11 rounded-full bg-gradient-to-br from-emerald-500 to-emerald-500 text-white shadow-sm flex items-center justify-center font-bold text-xs shrink-0 active:scale-95 transition-transform"
```
Change: `bg-gradient-to-br from-brand-grad-from to-brand-grad-to text-brand-on-primary`.

Current (`profile-client.tsx:203`):
```tsx
        <div className="w-20 h-20 rounded-full bg-gradient-to-br from-emerald-500 to-emerald-500 text-white flex items-center justify-center text-2xl font-extrabold shadow-md mb-3 ring-4 ring-emerald-50">
```
Change: `bg-gradient-to-br from-brand-grad-from to-brand-grad-to text-brand-on-primary ... ring-4 ring-brand-soft`. Also add `showThemeEditor` state, compact `Color Theme` row button (with 3 swatch dots + current label), and `<ThemeEditorSheet isOpen={showThemeEditor} onClose={() => setShowThemeEditor(false)} />`.

### 3.10 `src/components/financial-health-card.tsx`, `pwa-provider.tsx` & Auth Pages
- `financial-health-card.tsx`: update header sparkles icon tile (line 101), `Insights` button (line 113), `Save Target` button (line 368), score banner (line 421: `bg-gradient-to-br from-brand-grad-from via-brand-grad-via to-brand-grad-to text-brand-on-primary`), and `Close Insights` button (line 532). Keep `ratingColor`, savings progress bar, and forecast banner fixed semantic emerald/red.
- `pwa-provider.tsx`: update install icon tile (line 212) and `Install App` button (line 254). Keep sync toast (line 188) fixed green.
- Auth pages (`login/page.tsx`, `signup/page.tsx`, `forgot-password/page.tsx`, `reset-password/page.tsx`): swap logo badge (`bg-emerald-500 text-white` -> `bg-brand-primary text-brand-on-primary`), focus rings (`focus:ring-emerald-500` -> `focus:ring-brand-primary`), submit buttons (`bg-emerald-500 hover:bg-emerald-600` -> `bg-brand-primary hover:bg-brand-primary-hover text-brand-on-primary`), and secondary brand links (`text-brand-primary`). Leave `login/page.tsx` Demo Account checkmarks untouched.

---

## 4. Numbered Execution Order

1. Write `theme-migration-contract.test.ts` & `theme-validation.test.ts` (RED).
2. Create `supabase/migrations/0015_user_theme_config.sql`, `src/lib/validations/theme.ts`, and update `src/lib/db/schema.ts` (GREEN). Run Phase 1 tests.
3. Write `theme-color-math.test.ts` (RED).
4. Create `src/lib/theme/presets.ts`, `src/lib/theme/color-math.ts`, and update `src/app/globals.css` (GREEN). Run Phase 2 tests.
5. Write `theme-storage.test.ts` (RED).
6. Create `src/lib/theme/theme-storage.ts`, `src/lib/theme/server-theme.ts`, `src/app/actions/theme.ts`, `src/lib/hooks/use-theme.ts`, `src/components/theme-sync-bridge.tsx`, and wire `src/app/layout.tsx` + `src/app/(main)/layout.tsx` (GREEN). Run Phase 3 tests.
7. Create `src/components/theme-preview-card.tsx` and `src/components/theme-editor-sheet.tsx`; add compact trigger + mount to `src/components/profile-client.tsx`.
8. Rewire brand surfaces across `balance-card.tsx`, `accounts-client.tsx`, `recurring-bills-client.tsx`, `financial-health-card.tsx`, `bottom-nav.tsx`, `budget-summary-gauge.tsx`, `spending-trend-chart.tsx`, `budget-chart.tsx`, `dashboard-client.tsx` (avatar only), `pwa-provider.tsx`, and auth pages.
9. Register all 10 new runtime modules (`hardFail: true`) in `scripts/drift-check.ts`.
10. Run all verification gates: `npm run drift:check`, `npm test`, `npm run lint`, `npm run build:check`, `npm run build`.
11. Run manual QA checklist (online/offline/reset/bright-custom/shared-device switch).
12. **Do NOT run `npm run db:migrate` remotely until user explicitly approves** (remember `0014` is also pending remote apply). Update `docs/SESSION_STATE.md` and `CHANGELOG.md`.

---

## 5. Acceptance Criteria Checklist

- [ ] `Color Theme` row on `/profile` displays current name + 3 live swatch dots.
- [ ] `ThemeEditorSheet` has live mini hero + nav-ring preview, 6 presets, 3 custom pickers + `#RRGGBB` inputs, contrast warning, `Apply Custom Theme`, and single-tap `Reset to Default`.
- [ ] Preset tap & Reset apply immediately (`<16ms`), persist locally + remotely, and survive hard refresh with **zero flash** and **zero** `dangerouslySetInnerHTML`.
- [ ] Custom pickers preview live inside the sheet and commit only on `Apply Custom Theme`; `#FDE047` automatically flips `--brand-on-primary` to `#0F172A` with a warning banner.
- [ ] Income/expense/warning/danger/`ratingColor` remain fixed green/amber/red across all themes.
- [ ] Offline edits mark `dirty: true` and sync automatically on reconnect without touching transaction offline queues.
- [ ] Logout retains device's last theme on `/login` and `/signup`.
- [ ] User B (`theme_config = NULL`) logging in after User A's `dirty: true` edit never syncs User A's theme and resets to default Emerald.
- [ ] All 10 new runtime modules and `src/app/layout.tsx` are `<= 250 LOC` and registered in `scripts/drift-check.ts`.
- [ ] `npm run drift:check`, `npm test`, `npm run lint`, `npm run build:check`, and `npm run build` pass cleanly.



