# Business Context — Voney

> **Mandatory Reading:** Read this file before authoring any ADR, Spec, or Implementation Plan. Never evaluate Voney as a commercial SaaS product or invent monetization/enterprise workflows unless explicitly requested by the user.

## 1. Product Identity & Purpose
- **What Voney is:** A **personal / family private expense and cashflow tracker** for internal household use only (not a commercial product or multi-tenant SaaS).
- **Core Problem Solved:** Fast daily tracking of income, expenses, inter-wallet transfers, category budgets, and recurring bills across cash, bank accounts, and Indonesian e-wallets—with offline tolerance and instant mobile entry.

## 2. Users & Operating Environment
- **Users:** Individual owner and close family members managing personal and small-business cashflow (`scope: 'personal' | 'business'`).
- **Currency & Locale:** Indonesian Rupiah (`IDR` / `Rp`, `id-ID`), stored as `decimal(12, 2)` and processed via integer cents (`toCents`, `fromCents`).
- **Timezone:** `Asia/Jakarta` (`UTC+7`) for all current-day boundaries, monthly summaries, budget windows, and recurring bill due dates.
- **Platforms:** Next.js 16 web app + PWA (`public/sw.js`) deployed on Vercel, plus Capacitor 8 Android APK wrapping the SSR deployment.

## 3. Architectural & Product Constraints
- **No Commercial SaaS Assumptions:** Do NOT propose subscription tiers, Stripe billing, team/organization workspaces, growth funnels, or enterprise audit/admin portals unless explicitly instructed.
- **Strict User Data Isolation:** Each authenticated Supabase user (`auth.uid()`) owns their own accounts, transactions, budgets, recurring bills, and custom categories via PostgreSQL RLS and `SECURITY DEFINER` RPC checks. Only default system categories (`user_id IS NULL, is_default = true`) are globally shared.
- **Zero-Cost / Lean Infrastructure:** Hosted on Supabase (transaction pooler `:6543`, `@supabase/ssr`) and Vercel serverless; avoid heavy background infrastructure or paid third-party services unless requested.
