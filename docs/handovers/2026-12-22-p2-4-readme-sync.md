# Handover: P2-4 — `README.md` Stack, Database & Structure Sync

**Date:** 2026-12-22  
**Status:** Ready for Execution (Planning-Only Mode)  
**Spec:** `docs/superpowers/specs/2026-12-22-p2-4-readme-sync-design.md`  
**Plan:** `docs/superpowers/plans/2026-12-22-p2-4-readme-sync.md`  
**Baseline Commit:** `86fb5a6` (`vicky`)

---

## 1. File Map

| File Path | One-Line Purpose |
| :--- | :--- |
| `README.md` | Project overview, setup, DB/test commands, APK instructions, repo tree, license note |
| `docs/audit-remaining-issues.md` | Mark `P2-4` resolved locally and clear stale `P1-2` `0013` pending note |
| `docs/SESSION_STATE.md` | Record `P2-4` completion in recent work and pending backlog |
| `CHANGELOG.md` | Log `docs(readme)` change with Spec/Plan/Verification refs |
| `docs/superpowers/specs/README.md` | Update `2026-12-22-p2-4-readme-sync-design.md` status |
| `docs/superpowers/plans/README.md` | Update `2026-12-22-p2-4-readme-sync.md` status |

---

## 2. Exact Current Snippets & Replacement Instructions

### A. `README.md` — Badges (lines 5–11)
Current:
```markdown
![Next.js](https://img.shields.io/badge/Next.js-15%20(App%20Router)-black?style=for-the-badge&logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-5-blue?style=for-the-badge&logo=typescript)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-38bdf8?style=for-the-badge&logo=tailwindcss)
![Capacitor](https://img.shields.io/badge/Capacitor-v8-119EFF?style=for-the-badge&logo=capacitor)
![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL-3ecf8e?style=for-the-badge&logo=supabase)
![Drizzle ORM](https://img.shields.io/badge/Drizzle_ORM-v0.45-C5F74F?style=for-the-badge&logo=drizzle)
![PWA Ready](https://img.shields.io/badge/PWA-Offline_Ready-purple?style=for-the-badge&logo=pwa)
```
Replace line 5 with:
```markdown
![Next.js](https://img.shields.io/badge/Next.js-16.3%20(App%20Router)-black?style=for-the-badge&logo=next.js)
![React](https://img.shields.io/badge/React-19-149ECA?style=for-the-badge&logo=react)
```

### B. `README.md` — Soft Deletes (line 54)
Current:
```markdown
- **Soft Deletes (`deleted_at`)**: Safeguards transactions, budgets, and accounts with audit trail protection.
```
Replace with:
```markdown
- **Soft Deletes (`deleted_at`)**: Safeguards transactions, budgets, accounts (archived with preserved ledger history), and recurring bills (`ADR-0004`).
```

### C. `README.md` — Tech Stack (lines 67–76)
Current:
```markdown
- **Framework**: [Next.js 15](https://nextjs.org/) (App Router, Server Components & Server Actions)
- **Language**: [TypeScript](https://www.typescriptlang.org/) (Strict Mode)
- **Mobile Native**: [Capacitor 8](https://capacitorjs.com/) (Haptics, Status Bar, Splash Screen, Push Notifications)
- **Database**: [Supabase](https://supabase.com/) (PostgreSQL with Row Level Security & Auth)
- **ORM & Migrations**: [Drizzle ORM](https://orm.drizzle.team/) & custom migration runner
- **Styling**: [Tailwind CSS v4](https://tailwindcss.com/)
- **Icons**: [Lucide React](https://lucide.dev/)
- **Charts**: [Recharts](https://recharts.org/) (Dynamic SSR-safe imports)
- **Animation**: [GSAP](https://greensock.com/gsap/)
- **Deployment**: [Vercel](https://vercel.com/)
```
Replace with:
```markdown
- **Framework**: [Next.js 16.3.1](https://nextjs.org/) (App Router, React `19.2.8`, Server Components, Server Actions, `src/proxy.ts` route guard)
- **Language**: [TypeScript 5](https://www.typescriptlang.org/) (Strict Mode)
- **State & Validation**: [Zustand v5](https://zustand-demo.pmnd.rs/) (`localStorage` offline sync queue), [Zod v4](https://zod.dev/)
- **Mobile Native**: [Capacitor 8](https://capacitorjs.com/) (Haptics, Status Bar, Splash Screen, Push Notifications, Share, tracked offline fallback `capacitor-web/offline.html`)
- **Database & Auth**: [Supabase](https://supabase.com/) (PostgreSQL with Row Level Security, `@supabase/ssr` Auth, hardened `SECURITY DEFINER` RPCs)
- **ORM & Migrations**: Hybrid [Drizzle ORM](https://orm.drizzle.team/) (`withAuthDb` transaction-local RLS on Supavisor `:6543`, `prepare: false`) + `@supabase/ssr`/SQL RPCs (`ADR-0002`); SQL migrations `0001`–`0013` via `scripts/migrate.ts`
- **Time & Money**: `Asia/Jakarta` (`UTC+7`) calendar helpers & integer-cents math (`toCents` / `fromCents` / `sumAmounts`) in `src/lib/utils.ts`
- **Styling**: [Tailwind CSS v4](https://tailwindcss.com/)
- **Icons**: [Lucide React](https://lucide.dev/)
- **Charts**: [Recharts](https://recharts.org/) (Dynamic SSR-safe imports)
- **Animation**: [Motion](https://motion.dev/) (`motion ^13.1.1`)
- **Testing**: Node.js native test runner via `tsx` (`tsx --test`)
- **Deployment**: [Vercel](https://vercel.com/)
```

### D. `README.md` — Prerequisites, Env Port Guidance & Demo Note (lines 81–116)
Current:
```markdown
### Prerequisites
- Node.js 18+ or 20+
```
Replace with:
```markdown
### Prerequisites
- Node.js `20.6+` (required for `--env-file=.env.local` in npm scripts)
```

Current:
```markdown
Fill in your Supabase credentials:
```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-key
DATABASE_URL=postgresql://postgres:[PASSWORD]@db.[PROJECT-ID].supabase.co:5432/postgres
```
```
Replace with:
```markdown
Fill in your Supabase credentials:
```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-key
# Direct connection (port 5432) for scripts/migrations (.env.example)
DATABASE_URL=postgresql://postgres:[PASSWORD]@db.[PROJECT-ID].supabase.co:5432/postgres
```

> **Vercel / Serverless Runtime (`DATABASE_URL`):** Production & Preview serverless environments MUST use Supabase's Supavisor **transaction pooler** on **`port 6543`** (compatible with `prepare: false` in `src/lib/db/pool-options.ts`). Never use direct `:5432` in serverless runtime.
```

Also add a short bullet under `### 💡 Development Shortcuts & Tips`:
```markdown
- **Public Demo Account**: A one-tap Demo Account button is available directly on `/login` for portfolio previews (no credentials duplicated here; personal/family accounts stay isolated via PostgreSQL RLS).
```

### E. `README.md` — Android / Capacitor Offline & Stale APK Note (lines 139–170)
Current:
```markdown
Voney is powered by **Capacitor 8** to provide a fast native Android app experience wrapping the live production server with native device features.
```
Replace with:
```markdown
Voney is powered by **Capacitor 8** to provide a fast native Android app experience wrapping the live production server with native device features and a tracked offline/HTTP error fallback (`capacitor-web/offline.html` via `server.errorPath`).
```

Current:
```markdown
### 📥 Download APK (latest build — 5.4 MB)

[![Download APK](https://img.shields.io/badge/Download-APK_5.4_MB-4F46E5?style=for-the-badge&logo=android)](./android-app/capacitor-debug.apk)

| Artifact | Size | Link |
|---|---|---|
| `capacitor-debug.apk` (Capacitor debug) | ~5.4 MB | [⬇️ Download](./android-app/capacitor-debug.apk) |
| `app-release-signed.apk` (TWA legacy) | ~2.1 MB | [⬇️ Download](./android-app/app-release-signed.apk) |
```
Replace with:
```markdown
### 📥 Prebuilt APK Artifacts

> **Rebuild Notice:** `android-app/capacitor-debug.apk` (`~5.7 MB`, built `Aug 23`) predates `capacitor-web/offline.html` (`server.errorPath` in `f5d223f`). Run `npx cap sync android` and `cd android && ./gradlew assembleDebug` to bundle the latest wrapper changes.

| Artifact | Size | Link |
|---|---|---|
| `capacitor-debug.apk` (Capacitor debug — pre-`offline.html`) | ~5.7 MB | [⬇️ Download](./android-app/capacitor-debug.apk) |
| `app-release-signed.apk` (TWA legacy) | ~2.1 MB | [⬇️ Download](./android-app/app-release-signed.apk) |
```

### F. `README.md` — Testing & Database (lines 178–194)
Current:
```markdown
## 🧪 Testing & Database

### Running Unit Tests
Voney includes lightweight unit tests for the Financial Health 4-pillar calculation algorithm:
```bash
npx tsx src/lib/__tests__/financial-health.test.ts
```

### Database Schema & Migrations
- Schema definitions: `src/lib/db/schema.ts`
- SQL migrations: `supabase/migrations/`
- Push schema directly to database:
```bash
npm run db:push
```
```
Replace with:
```markdown
## 🧪 Testing & Database

### Running Tests & Verification Gates
Tests run via Node's native test runner (`tsx --test`):
```bash
npm run drift:check       # Architectural invariants, SSOT, <= 250 LOC helpers, security
npm test                  # Full unit & contract test suite (RLS tests env-gated)
npm run test:smoke        # Core utils smoke test
npm run test:rls:anon     # Live anon RLS check (requires Supabase URL & anon key)
npm run lint              # ESLint (including React 19 rules)
npm run build:check       # TypeScript strict check (tsc --noEmit)
npm run build             # Next.js production build
```

> **Live 2-User RLS Test (Non-Prod Only):** `npm run test:rls` executes destructive cross-tenant isolation tests only when `SUPABASE_ALLOW_DESTRUCTIVE_RLS_TESTS=1`, `SUPABASE_SERVICE_ROLE_KEY`, and `DATABASE_URL` point at a dedicated non-production/staging Supabase project.

### Database Schema & Migrations
- Authoritative SQL migrations: `supabase/migrations/` (`0001`–`0013`)
- Schema & TypeScript type map: `src/lib/db/schema.ts`
- Apply migrations transactionally (tracked in `public._migrations`):
```bash
npm run db:migrate
```

> **Do NOT run `npm run db:push` against Supabase.** `drizzle-kit push` conflicts with SQL RLS policies, auth triggers, and hardened `SECURITY DEFINER` RPCs (`0011`–`0013`).
```

### G. `README.md` — Project Structure & License (lines 198–242)
Current:
```markdown
```text
voney-money-manager/
├── android/                    # Capacitor native Android project
│   ├── app/                    # Android application module
│   │   └── build/outputs/apk/  # Generated APK binaries
│   └── capacitor.settings.gradle
├── src/
│   ├── app/                    # Next.js 15 App Router
│   │   ├── (auth)/             # Login & Signup routes
│   │   ├── (main)/             # Main layout & tab routes
│   │   │   ├── page.tsx        # Dashboard page
│   │   │   ├── add/            # Add Transaction & Transfer
│   │   │   ├── transactions/   # Transaction list & Historical Health
│   │   │   ├── budgets/        # Category budgets
│   │   │   ├── accounts/       # Wallets & Account manager
│   │   │   └── recurring/      # Recurring subscriptions manager
│   │   ├── actions/            # Server Actions (CRUD & Mutations)
│   │   ├── manifest.ts         # Web App Manifest
│   │   └── layout.tsx          # Root layout with PWAProvider
│   ├── components/             # Reusable UI & Feature components
│   │   ├── balance-card.tsx
│   │   ├── financial-health-card.tsx
│   │   ├── speed-keypad.tsx
│   │   ├── category-grid.tsx
│   │   └── ...
│   ├── lib/                    # Business logic, helpers & DB
│   │   ├── __tests__/          # Unit tests (financial health, RLS)
│   │   ├── financial-health.ts # Health score & forecast engine
│   │   ├── offline-sync.ts     # Offline queue & auto-sync
│   │   ├── utils.ts            # Cents math & currency formatters
│   │   ├── db/schema.ts        # Drizzle ORM schema with indexes
│   │   └── supabase/           # Server & browser clients
│   └── constants/              # Categories, colors & icons
├── capacitor.config.ts         # Capacitor 8 configuration
├── supabase/
│   └── migrations/             # SQL database migrations
└── public/
    ├── sw.js                   # Service Worker
    └── icons/                  # App icons
```

---

## 📄 License

This project is licensed under the **MIT License**.
```
Replace with:
```markdown
```text
voney-money-manager/
├── android/                    # Capacitor native Android project
├── android-app/                # Prebuilt APK artifacts (capacitor-debug.apk, legacy TWA)
├── capacitor-web/
│   └── offline.html            # Tracked offline/HTTP errorPath screen
├── docs/                       # ADRs, specs, plans, handovers, SESSION_STATE.md
├── scripts/                    # migrate.ts, drift-check.ts, seed scripts
├── src/
│   ├── proxy.ts                # Next.js 16 session/route guard
│   ├── app/                    # Next.js 16.3 App Router
│   │   ├── (auth)/             # login, signup, forgot-password, reset-password
│   │   ├── (main)/             # page, add, transactions, budgets, accounts, recurring, profile
│   │   ├── actions/            # Server Actions (auth, accounts, budgets, categories, dashboard, recurring, transactions)
│   │   ├── auth/callback/      # OAuth/recovery callback with redirect sanitization
│   │   ├── manifest.ts         # Web App Manifest
│   │   └── layout.tsx          # Root layout with PWAProvider
│   ├── components/             # Reusable UI & Feature components
│   ├── lib/
│   │   ├── __tests__/          # node:test suites (unit, contract, env-gated RLS)
│   │   ├── accounts/           # Balance adjustment & archive-only delete tx helpers
│   │   ├── auth/               # Redirect sanitization
│   │   ├── db/                 # Drizzle schema, withAuthDb, analytics & predicates
│   │   ├── offline-sync/       # DI queue storage & sync runner (+ facade offline-sync.ts)
│   │   ├── store/              # Zustand store & integer-cents optimistic reducers
│   │   ├── transactions/       # Query helpers, read queries, ledger RPCs & tx writes
│   │   ├── validations/        # Centralized Zod v4 schemas
│   │   ├── supabase/           # Server & browser clients
│   │   ├── financial-health.ts # Health score & forecast engine
│   │   └── utils.ts            # Cents math, Asia/Jakarta date helpers & formatters
│   └── constants/              # Categories, colors & icons
├── capacitor.config.ts         # Capacitor 8 configuration (webDir: capacitor-web)
├── supabase/
│   └── migrations/             # Authoritative SQL migrations (0001–0013)
└── public/
    ├── sw.js                   # Static-asset-only Service Worker
    └── icons/                  # App icons
```

---

## 📄 License

Private repository (`"private": true` in `package.json`). No `LICENSE` file is currently present in the repository root.
```

### H. `docs/audit-remaining-issues.md`
- Under `### P1-2`: remove `- **Remaining:** Apply \`supabase/migrations/0013_archived_account_ledger_support.sql\` via \`npm run db:migrate\` alongside Vercel deploy.` and note `0013` was applied `2026-12-19T12:23:40.740Z`.
- Under `### P2-4`: mark `*(Resolved Locally)*` and replace `Evidence`/`Impact` with a short `Status` summary referencing `README.md` updates.

### I. `docs/SESSION_STATE.md`, `CHANGELOG.md`, Index Files
- Add `P2-4` to `Completed Recently` (renumber list cleanly) and remove `README.md` drift from pending items in `docs/SESSION_STATE.md`.
- Add `[2026-12-22]` `docs(readme)` entry in `CHANGELOG.md` citing Spec/Plan/Handover and verification outputs.
- Set `2026-12-22-p2-4-readme-sync-design.md` -> `Implemented Locally` in `docs/superpowers/specs/README.md` and `2026-12-22-p2-4-readme-sync.md` -> `Done Locally` in `docs/superpowers/plans/README.md`.

---

## 3. Do Not Touch List

| Path | Reason |
| :--- | :--- |
| `package.json` | Option A explicitly leaves `"db:push"` untouched |
| `.env.example` | Remains a `:5432` migration example; explained in `README.md` |
| `src/**`, `scripts/**`, `supabase/**` | Documentation-only task |
| `capacitor.config.ts`, `capacitor-web/offline.html`, `android-app/**` | No wrapper or APK rebuild in scope |
| `LICENSE` | Do not fabricate license terms without explicit user choice |

---

## 4. Execution Order

1. Run baseline `grep` on `README.md` to confirm stale references (RED).
2. Apply edits A–G to `README.md`.
3. Re-run `grep` checks (zero stale refs; `db:push` matches only the do-not-run warning; zero demo credentials).
4. Apply edits H–I (`docs/audit-remaining-issues.md`, `docs/SESSION_STATE.md`, `CHANGELOG.md`, spec/plan README indexes).
5. Run `npm run drift:check` and `git diff --stat`.

---

## 5. Acceptance Criteria Checklist

- [ ] No `Next.js 15`, `Next.js-15`, `GSAP`, `greensock`, `financial-health.test.ts`, `Node.js 18`, `MIT License`, `password123`, or `voney.demo` remains in `README.md`.
- [ ] `db:push` appears in `README.md` only in the explicit do-not-run warning.
- [ ] `:5432` (migrations) vs `:6543` (Vercel/serverless runtime) clearly distinguished.
- [ ] Project tree matches live directories and routes verified at `86fb5a6`.
- [ ] `android-app/capacitor-debug.apk` rebuild notice accurately states it predates `f5d223f` (`offline.html`).
- [ ] `npm run drift:check` exits `0` (`All 7 *-design.md spec(s) have matching plan files`).
- [ ] `git diff --stat` contains only documentation files.
