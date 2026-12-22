# Design Spec: User-Customizable Brand Color Theme (`0015`)

- **Date:** 2026-12-22
- **Status:** Approved for Implementation (Checkpoints 1–3 Complete; Zero Code Written)
- **ADR:** [ADR-0006](../../adr/0006-user-color-theme-persistence.md)
- **Related Plan:** [2026-12-22-user-color-theme.md](../plans/2026-12-22-user-color-theme.md)
- **Related Handover:** [2026-12-22-user-color-theme.md](../../handovers/2026-12-22-user-color-theme.md)

---

## 1. Executive Summary

Add a **Color Theme** editor to `/profile` letting each user select from **6 curated brand presets** or configure a **custom 3-color override** (`Primary`, `Gradient End`, `Glow Accent`), plus a one-tap **Reset to Default** button restoring Voney's exact current Emerald/Teal/Cyber-Mint/Lime identity.

Persistence uses a **3-layer local-first architecture** (`ADR-0006`):
- `public.users.theme_config` (`JSONB`, nullable, migration `0015`) — authoritative per-user cross-device store.
- `localStorage` (`voney_theme`) — offline-safe local cache carrying `{ config, updatedAt, dirty, ownerUserId }`.
- Non-`HttpOnly` cookie (`voney_theme`) — zero-flash SSR mirror read inside `src/app/layout.tsx` via `cookies()` (no `dangerouslySetInnerHTML`).

Only **brand surfaces** recolor (hero card gradients, active bottom-nav spinning glow ring, healthy animated gauge & spending-trend glow/strokes, primary buttons/active rings, avatar hero accents, PWA install accent, and auth-page brand accents). Semantic finance colors (income green, expense red, warning amber, danger red, `ratingColor`) remain fixed. On logout, the cookie and `localStorage` visual state persist so `/login` and `/signup` display the device's last theme; `ownerUserId` isolates account ownership on next sign-in.

---

## 2. UX Flow

### 2.1 Entry Point (`/profile`)
Inside the existing **Security & App** card in `src/components/profile-client.tsx` (below `Security` / above `Log Out`, or right above `Offline Queue` — adding a single compact row button keeping `profile-client.tsx` growth minimal):
- Icon tile (`Palette`, `bg-brand-soft text-brand-primary`) + label `Color Theme` + subtitle showing current theme name (e.g. `Emerald Mint` or `Custom`).
- Right side: 3 tiny overlapping circular color swatches (`brand-grad-from`, `brand-grad-to`, `brand-glow-2`) + `ChevronRight`.
- Tapping opens the extracted **`ThemeEditorSheet`** modal/bottom-sheet (`<= 250 LOC`).

### 2.2 `ThemeEditorSheet` Layout & Interactions
1. **Header:** Title `Color Theme`, close (`X`) button (`44x44px` tap target).
2. **Live Mini Preview Card:** Renders a scaled-down mock hero card (using draft gradient + `--brand-on-primary` ink) alongside a miniature active bottom-nav icon tile (using draft 6-stop conic glow ring). Reflects draft changes immediately.
3. **Curated Presets Grid (`grid-cols-2 sm:grid-cols-3`, `min-h-[44px]`):**
   - Tapping any preset **applies and persists immediately** (updates CSS vars on `<html>`, `<meta name="theme-color">`, `localStorage`, cookie, and triggers `updateThemePreference` if online).
   - Active preset shows a crisp ring + checkmark badge.
4. **Custom Override Section (3 native `<input type="color">` + editable `#RRGGBB` hex inputs):**
   - `Primary` (`primary`) — main buttons, card gradient start, active nav icon/label, avatar accent.
   - `Gradient End` (`gradientEnd`) — hero card gradient end (mid stop auto-blended 50/50).
   - `Glow Accent` (`glowAccent`) — bottom-nav spinning conic ring, gauge & spending-trend animated glow.
   - Dragging a color picker updates **only the sheet's draft state & mini preview** (never spams the server or mutates global UI until confirmed).
   - **Contrast Check:** If contrast ratio between `primary` (or `gradientEnd`) and `#FFFFFF` is `< 4.5:1`, compute `--brand-on-primary` automatically (`#0F172A` vs `#FFFFFF`, picking whichever achieves higher WCAG contrast) and show a non-blocking amber warning banner: *"Low contrast with white text — dark text will be used automatically for readability."*
   - **Apply Custom Theme** button (`min-h-[44px]`, disabled if any hex input fails `/^#[0-9A-Fa-f]{6}$/` or unchanged from saved config): commits the custom config across all 3 storage layers and closes the sheet (or displays inline `"Saved"` toast).
5. **Footer Action — `Reset to Default`:**
   - Single tap, **no confirmation modal**, always visible at bottom of sheet (`min-h-[44px]`).
   - Disabled only when current config is already the unmodified default preset (`presetId === 'emerald' && !custom`).
   - Immediately resets CSS vars to Emerald Mint defaults, removes custom overrides, writes `theme_config = NULL` via `updateThemePreference(null)` (or queues `config: null, dirty: true` when offline), updates `localStorage` + cookie, and shows `"Theme reset to default"`.

---

## 3. Data Contracts, SQL Migration & Server Action

### 3.1 SQL Migration (`supabase/migrations/0015_user_theme_config.sql`)
Additive, idempotent, zero-backfill, no changes to `handle_new_user()` or existing RLS policies (`Users can view their own profile` / `Users can update their own profile` in `0001_initial_schema.sql` enforce `auth.uid() = id`):

```sql
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS theme_config JSONB DEFAULT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'users_theme_config_object_check'
      AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_theme_config_object_check
      CHECK (
        theme_config IS NULL
        OR (
          jsonb_typeof(theme_config) = 'object'
          AND octet_length(theme_config::text) <= 512
        )
      );
  END IF;
END
$$;
```

### 3.2 Drizzle Schema Map (`src/lib/db/schema.ts`)
Add `themeConfig` to the existing `users` table definition (keep in sync with `0015`; never run `drizzle-kit push`):

```ts
themeConfig: jsonb('theme_config').$type<ThemeConfigRecord | null>(),
```

*(Canonical `ThemeConfigRecord` type lives in `src/lib/validations/theme.ts` and is re-exported/imported without redeclaring `interface User`.)*

### 3.3 Zod Validation Contract (`src/lib/validations/theme.ts`)
```ts
export const THEME_PRESET_IDS = [
  'emerald',
  'ocean',
  'indigo',
  'sunset',
  'violet',
  'graphite',
] as const;

export const hexColorSchema = z
  .string()
  .trim()
  .regex(/^#[0-9A-Fa-f]{6}$/, 'Color must be a 6-digit hex code (e.g. #00BC7D)')
  .transform((hex) => hex.toUpperCase());

export const customThemeColorsSchema = z.object({
  primary: hexColorSchema,
  gradientEnd: hexColorSchema,
  glowAccent: hexColorSchema,
});

export const themeConfigSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('preset'),
    presetId: z.enum(THEME_PRESET_IDS),
    updatedAt: z.number().int().nonnegative(),
  }),
  z.object({
    mode: z.literal('custom'),
    presetId: z.enum(THEME_PRESET_IDS).default('emerald'), // base preset for fallback/label
    custom: customThemeColorsSchema,
    updatedAt: z.number().int().nonnegative(),
  }),
]);

export type ThemePresetId = (typeof THEME_PRESET_IDS)[number];
export type CustomThemeColors = z.infer<typeof customThemeColorsSchema>;
export type ThemeConfigRecord = z.infer<typeof themeConfigSchema>;
```

- **Reset representation:** `null` in `public.users.theme_config` means "default `emerald` preset, unmodified".
- **Cookie value (`voney_theme`):** URI-encoded compact JSON of `ThemeConfigRecord` (max `~160` bytes; no `ownerUserId`, no PII). `SameSite=Lax; Path=/; Max-Age=31536000` (not `HttpOnly`, so client writes mirror instantly; add `Secure` when `window.location.protocol === 'https:'`). On Reset, cookie is deleted (`Max-Age=0`) or set to `emerald` (deleting keeps SSR default path fast and clean).

### 3.4 `localStorage` Envelope (`voney_theme`)
```ts
export interface StoredThemeEnvelope {
  config: ThemeConfigRecord | null; // null = explicitly reset to default
  updatedAt: number;                // ms epoch (Date.now())
  dirty: boolean;                   // true when remote DB write has not succeeded yet
  ownerUserId: string | null;       // Supabase user.id that authored this entry
}
```

### 3.5 Server Action (`src/app/actions/theme.ts`, `<= 80 LOC`)
Dedicated Server Action module (`src/app/actions/auth.ts` is already `253 LOC`, so do **not** add to `auth.ts`). Uses `@supabase/ssr` (matching `ADR-0002` for simple single-row CRUD; no raw `db` or Drizzle cold start):

- `updateThemePreference(input: ThemeConfigRecord | null): Promise<{ success: boolean; error?: string }>`
  - Authenticates via `supabase.auth.getUser()`; returns `{ success: false, error: 'Not authenticated' }` if missing.
  - Validates `input`: either `null` or `themeConfigSchema.safeParse(input)`.
  - Updates `public.users` with `{ theme_config: parsedValue }` `.eq('id', user.id)`.
  - Checks `{ error }` and returns `{ success: false, error: dbError.message }` on failure.
  - Does **not** call `revalidatePath('/', 'layout')` (avoids invalidating every cached route fetch on a theme toggle); the client updates CSS vars, cookie, and `localStorage` immediately, and `RootLayout` reads the updated cookie on next SSR navigation.
- `src/lib/theme/server-theme.ts` (`<= 60 LOC`) loads `{ userId, remoteTheme }` inside `src/app/(main)/layout.tsx` via `@supabase/ssr` (one PK lookup `select theme_config from users where id = auth.uid()`, validated with `themeConfigSchema.safeParse`; invalid values fall back to `null`). `src/app/actions/auth.ts` (`253 LOC`) stays untouched. `src/app/layout.tsx` reads **only** the `voney_theme` cookie (`0` extra DB queries on every page load).

---

## 4. Theme Tokens, Presets & Pure Logic Signatures

### 4.1 CSS Custom Properties (`src/app/globals.css`)
Define defaults on `:root` matching Voney's exact current appearance, and expose Tailwind v4 utility aliases inside `@theme inline`:

| CSS Variable | Default (`emerald`) | Role |
| :--- | :--- | :--- |
| `--brand-primary` | `#00BC7D` | Primary buttons, active nav icon/label, avatar start, active borders |
| `--brand-primary-hover` | `#00A877` | Hover/pressed state of primary CTAs |
| `--brand-primary-soft` | `#ECFDF5` | Soft brand icon tile backgrounds, light focus chips |
| `--brand-primary-soft-border` | `#D1FAE5` | Subtle border on soft brand badges/banners |
| `--brand-on-primary` | `#FFFFFF` | Foreground ink on `--brand-primary` / hero card gradient (`#FFFFFF` or `#0F172A`) |
| `--brand-grad-from` | `#00BC7D` | Hero card gradient start (matches Tailwind v4 `emerald-500`) |
| `--brand-grad-via` | `#00D492` | Hero card gradient mid (matches Tailwind v4 `emerald-400`) |
| `--brand-grad-to` | `#46ECD5` | Hero card gradient end (matches Tailwind v4 `teal-300`) |
| `--brand-glow-1` | `#6FF7CC` | Conic ring stop 1 & SVG gauge/chart cycle |
| `--brand-glow-2` | `#44EBCF` | Primary glow / active chart dot / drop-shadow flood color |
| `--brand-glow-3` | `#ADFA1F` | Secondary accent stop inside conic ring & animated SVG gradient |
| `--brand-glow-4` | `#C8FF5A` | Bright highlight peak inside conic ring |
| `--brand-glow-5` | `#89F5A0` | Transitional stop inside conic ring |
| `--brand-glow-6` | `#37D8C5` | Closing transitional stop inside conic ring |
| `--brand-meta-color` | `#059669` | Browser/PWA `<meta name="theme-color">` & trend reference label |
| `--brand-area-mid` | `#059669` | Spending-trend SVG area gradient mid/end stop |
| `--brand-ring-ref` | `#6EE7B7` | Spending-trend `Today` dashed reference line |
| `--brand-ring-cursor` | `#A7F3D0` | Spending-trend hover tooltip cursor line |

Expose in `@theme inline`:
```css
--color-brand-primary: var(--brand-primary);
--color-brand-primary-hover: var(--brand-primary-hover);
--color-brand-soft: var(--brand-primary-soft);
--color-brand-soft-border: var(--brand-primary-soft-border);
--color-brand-on-primary: var(--brand-on-primary);
--color-brand-grad-from: var(--brand-grad-from);
--color-brand-grad-via: var(--brand-grad-via);
--color-brand-grad-to: var(--brand-grad-to);
```

### 4.2 Curated Presets (`src/lib/theme/presets.ts`, `<= 150 LOC`)
| `presetId` | Label | `primary` | `gradVia` | `gradTo` | `glow1 / glow2 / glow3` | `metaColor` |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `emerald` | `Emerald Mint` *(Default)* | `#00BC7D` | `#00D492` | `#46ECD5` | `#6FF7CC / #44EBCF / #ADFA1F` | `#059669` |
| `ocean` | `Ocean Cyan` | `#0284C7` | `#0EA5E9` | `#22D3EE` | `#67E8F9 / #38BDF8 / #A5F3FC` | `#0369A1` |
| `indigo` | `Royal Indigo` | `#4F46E5` | `#6366F1` | `#818CF8` | `#A5B4FC / #818CF8 / #38BDF8` | `#4338CA` |
| `sunset` | `Sunset Coral` | `#EA580C` | `#F97316` | `#FB923C` | `#FDBA74 / #FB7185 / #FDE047` | `#C2410C` |
| `violet` | `Violet Pulse` | `#7C3AED` | `#8B5CF6` | `#C084FC` | `#D8B4FE / #A78BFA / #F472B6` | `#6D28D9` |
| `graphite` | `Graphite Slate` | `#334155` | `#475569` | `#64748B` | `#CBD5E1 / #94A3B8 / #38BDF8` | `#1E293B` |

*(Each preset also pins exact `glow4`, `glow5`, `glow6`, `primaryHover`, `primarySoft`, `primarySoftBorder`, `areaMid`, `ringRef`, `ringCursor`, and `onPrimary` = `#FFFFFF`.)*

### 4.3 Pure Color & Resolution Helpers (`src/lib/theme/color-math.ts`, `<= 140 LOC`)
- `hexToRgb(hex: string): { r: number; g: number; b: number }`
- `rgbToHex(rgb: { r: number; g: number; b: number }): string`
- `mixHex(hexA: string, hexB: string, ratio: number): string` — linear sRGB mix clamped `0..1`.
- `getRelativeLuminance(hex: string): number` — WCAG 2.1 formula.
- `getContrastRatio(hexA: string, hexB: string): number` — `(L1 + 0.05) / (L2 + 0.05)`.
- `resolveOnPrimary(primaryHex: string, gradEndHex?: string): { color: '#FFFFFF' | '#0F172A'; minWhiteContrast: number; isLowContrast: boolean }`
  - Evaluates white contrast against both `primaryHex` and `gradEndHex` (takes the worse/minimum). If `< 4.5`, picks whichever of `#FFFFFF` or `#0F172A` yields higher minimum contrast and marks `isLowContrast: true` when white `< 4.5`.
- `resolveThemeTokens(config: ThemeConfigRecord | null): ResolvedThemeTokens`
  - Returns exact preset tokens when `null` or `mode === 'preset'`.
  - For `mode === 'custom'`, derives:
    - `gradFrom = custom.primary`, `gradVia = mixHex(primary, gradientEnd, 0.5)`, `gradTo = custom.gradientEnd`
    - `primaryHover = mixHex(primary, '#000000', 0.14)`
    - `primarySoft = mixHex(primary, '#FFFFFF', 0.92)`
    - `primarySoftBorder = mixHex(primary, '#FFFFFF', 0.80)`
    - `glow1 = mixHex(glowAccent, '#FFFFFF', 0.25)`, `glow2 = glowAccent`, `glow3 = mixHex(glowAccent, gradientEnd, 0.45)`, `glow4 = mixHex(glowAccent, '#FFFFFF', 0.42)`, `glow5 = mixHex(glowAccent, primary, 0.35)`, `glow6 = mixHex(gradientEnd, primary, 0.30)`
    - `metaColor = mixHex(primary, '#000000', 0.12)`
    - `areaMid = mixHex(primary, '#000000', 0.10)`, `ringRef = mixHex(gradientEnd, '#FFFFFF', 0.35)`, `ringCursor = mixHex(gradientEnd, '#FFFFFF', 0.55)`
    - `onPrimary = resolveOnPrimary(primary, gradientEnd).color`
- `tokensToCssVars(tokens: ResolvedThemeTokens): Record<string, string>` — maps strictly to the allowlisted `--brand-*` keys above (typed CSS variables for React `style` prop on `<html>` or `element.style.setProperty`).

### 4.4 Brand Surfaces Wired to Tokens (Exact File List)
- **Hero cards:** `src/components/balance-card.tsx` (gradient only; income/expense status dots remain fixed emerald/red), `src/components/accounts-client.tsx` (gradient only), `src/components/recurring-bills-client.tsx` (header card gradient & eyebrow tint), `src/components/financial-health-card.tsx` (header icon badge, `Insights` link, score banner gradient, `Save Target` and `Close Insights` primary CTAs only; savings/income health bars and `ratingColor` remain fixed emerald/amber/red).
- **Bottom nav:** `src/components/bottom-nav.tsx` (active `conic-gradient` uses `--brand-glow-1..6`, active icon/text uses `text-brand-primary`, center `+` action button uses `bg-brand-primary text-brand-on-primary` / `bg-brand-soft text-brand-primary`).
- **Animated SVG charts & gauge:** `src/components/budget-summary-gauge.tsx` (healthy gradient & glow filter read `tokens.glow*`; warning/danger stay `#F59E0B`/`#EF4444`), `src/components/spending-trend-chart.tsx` (area/animated stroke/drop-shadow/active dot/reference line read `tokens.*`), `src/components/budget-chart.tsx` (`actual` line + activeDot use `tokens.primary`; `recommended` stays `#10B981`, `projected` stays `#F59E0B`).
- **Global chrome & CTAs:** `src/components/dashboard-client.tsx` (profile avatar circle gradient + `View All` / `Add` links only — budget progress / income / settled indicators stay fixed), `src/components/profile-client.tsx` (hero avatar circle + `Color Theme` row trigger), `src/components/pwa-provider.tsx` (install banner icon tile + `Install App` button; sync success toast stays green), and auth pages (`login`, `signup`, `forgot-password`, `reset-password` logo badge, input focus ring, primary submit button, secondary auth links — keeping Demo Account confirmation checkmarks fixed green).
- **Hero text contrast rule:** Hero cards and primary CTAs referencing `--brand-grad-from`/`--brand-primary` use `text-brand-on-primary` (and `opacity-80`/`opacity-85` for subtitles) instead of hardcoded `text-white` / `text-emerald-100`, so dark ink applies seamlessly when a bright custom theme is chosen.

---

## 5. State Machine, Reconciliation & Failure Modes

### 5.1 Reconciliation Rules (`src/lib/theme/theme-storage.ts`, `<= 190 LOC`, pure DI adapters)
Client storage helper accepts injectable `{ storage, readCookie, writeCookie, deleteCookie, applyTokens, isOnline, now, persistRemote }` for deterministic `node:test` coverage (matching `ADR-0003`). Uses `useSyncExternalStore` + `storage` event + custom `voney:theme-updated` event (`src/lib/hooks/use-theme.ts`, `<= 80 LOC`).

| Scenario on Authenticated `(main)` Mount / Login | `localStorage` State | Action Taken |
| :--- | :--- | :--- |
| **Fresh device, no local entry** | `null` | Adopt `remoteTheme` from `public.users.theme_config` (`null` -> default Emerald); write `localStorage` (`dirty: false, ownerUserId: user.id`) and mirror cookie (or delete cookie if `null`). |
| **Same user, clean local cache** | `ownerUserId === user.id && dirty === false` | If `remoteTheme?.updatedAt !== local.config?.updatedAt` (or one is `null` and the other isn't), remote DB wins -> overwrite `localStorage`, cookie, and `<html>` CSS vars + `<meta name="theme-color">`. |
| **Same user, unsynced local change** | `ownerUserId === user.id && dirty === true` | If `remoteTheme === null` or `local.updatedAt >= remoteTheme.updatedAt`, keep local visually and retry `updateThemePreference(local.config)` when online; on `{ success: true }`, set `dirty: false`. If `remoteTheme.updatedAt > local.updatedAt`, remote wins -> clear `dirty` and apply remote. |
| **Different user signs in after logout** | `ownerUserId !== user.id` | **NEVER sync `dirty` local entry to User B.** Immediately discard User A's envelope, adopt User B's `remoteTheme` (`null` -> default Emerald), write `localStorage` (`dirty: false, ownerUserId: user.id`), update cookie and `<html>` vars. |
| **Logout** | Any | **Do NOT clear** `localStorage` or `voney_theme` cookie. `/login` and `/signup` continue showing the device's last theme until another user authenticates. |

### 5.2 Failure & Recovery Modes
- **Corrupt cookie JSON / invalid hex / unknown presetId:** Zod `safeParse` fails -> ignore bad value and fall back silently to `emerald` preset default. Never throw during SSR `RootLayout`.
- **Corrupt `localStorage` JSON or storage quota failure:** Catch error, fall back to cookie / `remoteTheme` / default `emerald`. UI still works for the current session.
- **Offline preset tap / custom apply / reset:** Apply immediately to `document.documentElement`, `<meta name="theme-color">`, `localStorage` (`dirty: true`), and cookie. Do **not** touch the transaction offline queue. `PWAProvider`'s existing `online` listener and mount sync trigger `syncPendingTheme(userId)` once reconnected.
- **Server Action fails or returns `{ success: false }` (e.g., `0015` not yet migrated, network drop, 5xx):** Keep the optimistic local theme visible with `dirty: true` and show a concise non-blocking inline notice: *"Saved on this device — will sync when online."* Next reconnect or mount retries.
- **Double-submit / rapid preset taps:** Deduplicate in-flight `updateThemePreference` calls with a latest-wins revision guard (`syncSeq` / comparing `updatedAt` after promise resolves before flipping `dirty = false`), preventing an older preset response from clearing `dirty` on a newer tap.
- **SSR + `generateViewport` on Next.js 16:** Verify `generateViewport()` reading `await cookies()` builds cleanly without static-export errors (`src/app/layout.tsx` remains `<= 250 LOC`). Reading `cookies()` in root `layout.tsx` keeps pages dynamically rendered (already dynamic behind `src/proxy.ts`).

---

## 6. Acceptance Criteria

- [ ] `/profile` shows a **Color Theme** row displaying current theme name and 3 live swatch dots.
- [ ] Opening `ThemeEditorSheet` shows a live mini hero-card + bottom-nav glow-ring preview, all 6 curated presets, 3 custom color pickers (`Primary`, `Gradient End`, `Glow Accent`) with `#RRGGBB` text inputs, `Apply Custom Theme`, and `Reset to Default`.
- [ ] Tapping a preset applies immediately across brand surfaces, persists to `localStorage` + `voney_theme` cookie + `public.users.theme_config`, and survives hard refresh with **zero flash** of default Emerald and **zero** `dangerouslySetInnerHTML`.
- [ ] Editing custom pickers updates only the sheet preview until **Apply Custom Theme** is tapped; invalid hex disables Apply; bright colors automatically flip `--brand-on-primary` to `#0F172A` with a non-blocking warning.
- [ ] **Reset to Default** restores exact default Emerald/Teal/Cyber-Mint/Lime hexes in one tap (no modal) and stores `NULL` in `public.users.theme_config` (and deletes the `voney_theme` cookie).
- [ ] Income, expense, warning/over-budget, and `financial-health.ts` `ratingColor` remain fixed green/amber/red regardless of active brand theme.
- [ ] Changing theme while offline applies immediately (`dirty: true`) and syncs automatically upon reconnect (`online` event) without touching `voney_offline_transactions_queue`.
- [ ] Logging out leaves the device's last theme visible on `/login` and `/signup`.
- [ ] Logging in as User B (`theme_config = NULL`) after User A's unsynced `dirty: true` change never pushes User A's theme to User B and switches User B to default Emerald.
- [ ] SVG charts/gauges (`budget-summary-gauge.tsx`, `spending-trend-chart.tsx`, `budget-chart.tsx`) reflect the active theme in healthy/actual states immediately without reload.
- [ ] New/extracted modules are each `<= 250 LOC` and registered in `scripts/drift-check.ts`; `src/app/layout.tsx` remains `<= 250 LOC`.

---

## 7. Explicit Non-Goals

- Light/dark mode toggle or rewriting existing light-first surfaces.
- Recoloring semantic finance indicators (income, expense, warning, danger, `ratingColor`).
- Recoloring user/default category colors (`categories.color`).
- Dynamic `manifest.ts` or dynamic `capacitor-web/offline.html` (remain static default Emerald).
- Refactoring unrelated sections of `profile-client.tsx`, `dashboard-client.tsx`, or `accounts-client.tsx`.
- Multiple saved custom theme slots or theme import/export.

---

## 8. Verification Checklist (for Implementation Phase)

- Unit tests (`src/lib/__tests__/`, `node:test`, `<500ms`):
  - `theme-validation.test.ts` — Zod valid/invalid hexes, preset IDs, corrupt JSON, byte bounds.
  - `theme-color-math.test.ts` — `mixHex`, WCAG contrast, `resolveOnPrimary` auto-flip, `resolveThemeTokens` default exact match & custom derivation.
  - `theme-storage.test.ts` — DI tests covering fresh device, clean remote win, dirty same-user retry, `ownerUserId` mismatch isolation, logout retention, corrupt JSON fallback, rapid-tap `updatedAt` race, offline reset (`config: null`).
  - `theme-migration-contract.test.ts` — static check of `0015_user_theme_config.sql` (`IF NOT EXISTS`, `CHECK`, nullable, no `p_user_id`, no `handle_new_user()` change).
- Standard gates: `npm run drift:check`, `npm test`, `npm run lint`, `npm run build:check`, and `npm run build` (required because `layout.tsx`, Server Actions, and CSS tokens change).
- Manual QA: Online preset switch + hard refresh (zero flash), custom bright yellow contrast auto-ink, offline edit -> reconnect sync, logout -> `/login` keeps theme -> login as second user resets cleanly.




