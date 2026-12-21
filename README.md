# 💸 Voney — Mobile-First Personal Money Manager

<div align="center">

![Next.js](https://img.shields.io/badge/Next.js-16.3%20(App%20Router)-black?style=for-the-badge&logo=next.js)
![React](https://img.shields.io/badge/React-19-149ECA?style=for-the-badge&logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-5-blue?style=for-the-badge&logo=typescript)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-38bdf8?style=for-the-badge&logo=tailwindcss)
![Capacitor](https://img.shields.io/badge/Capacitor-v8-119EFF?style=for-the-badge&logo=capacitor)
![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL-3ecf8e?style=for-the-badge&logo=supabase)
![Drizzle ORM](https://img.shields.io/badge/Drizzle_ORM-v0.45-C5F74F?style=for-the-badge&logo=drizzle)
![PWA Ready](https://img.shields.io/badge/PWA-Offline_Ready-purple?style=for-the-badge&logo=pwa)

**A sleek, fast, mobile-first personal finance app built for effortless expense tracking, smart budget management, subscription monitoring, and financial health forecasting.**

[Live Demo](https://voney-money-manager.vercel.app) • [📥 Download APK](./android-app/capacitor-debug.apk) • [Features](#-features) • [Installation](#-getting-started) • [Android & Capacitor](#-android-app--capacitor-8)

</div>

---

## ✨ Features

### 🩺 1. Monthly Financial Health Score & Spending Forecast
- **0–100 Financial Health Gauge**: Automatically scored across 4 core pillars:
  - **Savings Rate (35%)**: Progress toward your customizable savings target (e.g. 20%).
  - **Budget Adherence (35%)**: Dynamic pacing vs monthly category limits.
  - **Runway & Buffer (15%)**: Days your current wallet balance sustains daily burn rate.
  - **Bill Punctuality (15%)**: Penalty-free recurring subscription discipline.
- **Customizable Target Savings Goal**: Interactive slider (1–80%) and quick presets (10%, 20%, 30%, 50%) saved to local storage.
- **Velocity Forecast**: Projects month-end spending based on real-time daily burn rate.
- **Historical Support**: Browse past months on `/transactions` to review past health scores and closed-month recap performance.

### ⚡ 2. Speed Numeric Keypad & Native Haptics
- Custom mobile-friendly numeric keypad with instant **`000`** IDR denomination key.
- Built-in arithmetic math evaluation (`+` and `-`) with live result computation.
- **Haptic Vibration Feedback**: Native vibration on key presses (`navigator.vibrate(10)`) with `aria-live="polite"` accessibility for screen readers.

### 📅 3. Recurring Bills & Subscription Manager
- Dedicated `/recurring` hub for monthly, weekly, and yearly recurring expenses (Netflix, Spotify, WiFi, Gym, Rent).
- Real-time countdown badges (`Due in 3 days`, `Due Today`, `Overdue`).
- **1-Tap "Mark Paid"**: Automatically logs the expense to your chosen wallet and calculates the next renewal date.
- Dashboard preview card for upcoming bills.

### 🎨 4. Custom Categories Manager
- Personalize categories with **34+ Lucide icons** and **16 vibrant color themes**.
- Manage default and custom income/expense categories directly from the `/add` screen or `/accounts`.

### 🔁 5. Multi-Wallet Accounts & Inter-Wallet Transfers
- Manage multiple accounts: Cash, Bank BCA, Mandiri, Dana, GoPay, OVO, etc.
- **Transfer Mode**: Transfer funds between wallets with balance checking, note logging, and atomic transaction updates.
- Hide / Show balance toggle with privacy masking (`••••••••`).

### 📊 6. Performance-Optimized Visual Analytics
- Interactive **7-Day & 30-Day Spending Area Charts** powered by Recharts.
- **Lazy Loaded Bundle**: Chart components are dynamically imported with skeleton loaders, reducing initial mobile JS load by ~80KB.
- Month-over-month comparison badge and category-level budget warning alerts.

### 🛡️ 7. Precision Math & Soft Deletes
- **Integer Cents Conversion**: Uses `toCents()` and `fromCents()` integer math in `lib/utils.ts` to prevent IEEE-754 floating-point drift.
- **Soft Deletes (`deleted_at`)**: Safeguards transactions, budgets, accounts (archived with preserved ledger history), and recurring bills (`ADR-0004`).
- **Composite DB Indexes**: Optimized PostgreSQL indexes on `(user_id, transaction_date DESC)` and `(user_id, month, year)`.

---

## 🛠️ Tech Stack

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

---

## 🚀 Getting Started

### Prerequisites
- Node.js `20.6+` (required for `--env-file=.env.local` in npm scripts)
- npm, pnpm, or yarn
- A [Supabase](https://supabase.com) project

### 1. Clone the repository
```bash
git clone https://github.com/vicky5571/voney-money-manager.git
cd voney-money-manager
```

### 2. Install dependencies
```bash
npm install
```

### 3. Setup Environment Variables
Copy `.env.example` to `.env.local`:
```bash
cp .env.example .env.local
```

Fill in your Supabase credentials:
```env
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-key
# Direct connection (port 5432) for scripts/migrations (.env.example)
DATABASE_URL=postgresql://postgres:[PASSWORD]@db.[PROJECT-ID].supabase.co:5432/postgres
```

> **Vercel / Serverless Runtime (`DATABASE_URL`):** Production & Preview serverless environments MUST use Supabase's Supavisor **transaction pooler** on **`port 6543`** (compatible with `prepare: false` in `src/lib/db/pool-options.ts`). Never use direct `:5432` in serverless runtime.

### 4. Run Database Migrations
Apply all schema tables, composite indexes, soft deletes, and triggers:
```bash
npm run db:migrate
```

### 5. Start Development Server
```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) on your browser.

### 💡 Development Shortcuts & Tips

- **Test Onboarding Flow ("Get Started" Banner)**:
  Preview or test the onboarding checklist at any stage without having to create a new user account:
  - `http://localhost:3000/?onboarding=step1` (or `preview`): Simulates a brand new user (Step 1 "Create wallet" active)
  - `http://localhost:3000/?onboarding=step2`: Simulates wallet created (Step 2 "Add transaction" active)
  - `http://localhost:3000/?onboarding=step3`: Simulates wallet & transaction created (Step 3 "Set budget" active)
  - `http://localhost:3000/?onboarding=done`: Simulates all steps completed (hides the banner)
- **Public Demo Account**: A one-tap Demo Account button is available directly on `/login` for portfolio previews (no credentials duplicated here; personal/family accounts stay isolated via PostgreSQL RLS).

---

## 🤖 Android App & Capacitor 8

Voney is powered by **Capacitor 8** to provide a fast native Android app experience wrapping the live production server with native device features and a tracked offline/HTTP error fallback (`capacitor-web/offline.html` via `server.errorPath`).

### Prerequisites for Android Builds
- **Java (JDK 21)**: `brew install --cask temurin@21`
- **Android SDK**: `brew install --cask android-commandlinetools` (or Android Studio)

### 🔨 Building the APK Locally
```bash
# 1. Sync Capacitor configuration & plugins
npm run cap:sync

# 2. Build Debug APK
cd android && ./gradlew assembleDebug
```
The compiled APK will be output to:
```text
android/app/build/outputs/apk/debug/app-debug.apk
```

### 📥 Prebuilt APK Artifacts

> **Rebuild Notice:** `android-app/capacitor-debug.apk` (`~5.7 MB`, built `Aug 23`) predates `capacitor-web/offline.html` (`server.errorPath` in `f5d223f`). Run `npx cap sync android` and `cd android && ./gradlew assembleDebug` to bundle the latest wrapper changes.

| Artifact | Size | Link |
|---|---|---|
| `capacitor-debug.apk` (Capacitor debug — pre-`offline.html`) | ~5.7 MB | [⬇️ Download](./android-app/capacitor-debug.apk) |
| `app-release-signed.apk` (TWA legacy) | ~2.1 MB | [⬇️ Download](./android-app/app-release-signed.apk) |

### 📲 Installing on Device
Connect your Android phone with USB Debugging enabled:
```bash
adb install android/app/build/outputs/apk/debug/app-debug.apk
```
Or open the Android project in Android Studio:
```bash
npm run cap:open
```

---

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

---

## 📂 Project Structure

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
