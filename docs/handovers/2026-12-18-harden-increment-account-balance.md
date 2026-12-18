# Handover: Harden `increment_account_balance` RPC & Agent Docs Alignment

- **Date:** 2026-12-18
- **Status:** Code, migration, ADR, plan, and unit/contract tests complete locally. **Database migration `0011` NOT yet applied to remote Supabase.**
- **Plan:** [2026-12-18-harden-increment-account-balance.md](../superpowers/plans/2026-12-18-harden-increment-account-balance.md)
- **ADR / Spec:** [2026-12-18-harden-increment-account-balance-adr.md](../superpowers/specs/2026-12-18-harden-increment-account-balance-adr.md)

---

## 1. What Was Done

### A. Project Documentation Re-Alignment
- Updated [AGENTS.md](../../AGENTS.md) and [architecture-system-invariants.md](../architecture-system-invariants.md) to reflect actual runtime architecture (`@supabase/ssr` PostgREST + PostgreSQL RPCs, `scripts/migrate.ts` SQL runner, `motion`, Capacitor 8, React 19 ESLint rules, `Asia/Jakarta` timezone boundaries, `toCents`/`fromCents`, and `SECURITY DEFINER` `auth.uid()` invariants).

### B. Security Fix — Cross-Tenant Balance Tampering (`Option B`)
- Created [0011_harden_increment_account_balance.sql](../../supabase/migrations/0011_harden_increment_account_balance.sql):
  - Drops `public.increment_account_balance(UUID, NUMERIC, UUID)`.
  - Creates 2-arg `public.increment_account_balance(p_account_id UUID, p_amount NUMERIC)` with `SECURITY DEFINER`, `SET search_path = ''`, `auth.uid()` enforcement, `p_amount IS NOT NULL`, and `deleted_at IS NULL`.
  - Revokes `EXECUTE` from `PUBLIC`, `anon`, and `service_role`; grants `EXECUTE` solely to `authenticated`.
- Created [adjust-balance.ts](../../src/lib/accounts/adjust-balance.ts):
  - Extracted `adjustAccountBalanceAtomic(supabase, accountId, delta)` out of `"use server"` `transactions.ts`.
  - Normalizes `delta` with `fromCents(toCents(delta))`, validates finite `delta` and non-empty `accountId`, invokes the 2-arg RPC, and throws on any RPC error or invalid response (no read-modify-write fallback).
- Updated callers in [transactions.ts](../../src/app/actions/transactions.ts) (7 call sites) and [recurring.ts](../../src/app/actions/recurring.ts) (`payRecurringBill`).
- Added/updated tests:
  - [adjust-account-balance.test.ts](../../src/lib/__tests__/adjust-account-balance.test.ts) (`6` unit tests)
  - [increment-balance-migration.test.ts](../../src/lib/__tests__/increment-balance-migration.test.ts) (`3` SQL contract tests)
  - [rls.test.ts](../../src/lib/__tests__/rls.test.ts) (`2` env-gated integration checks, including 2-user cross-tenant RPC isolation)

---

## 2. Verification Snapshot (Observed Before Handover)

- `npm test`: `20` total tests reported (`18` passed, `0` failed, `2` skipped in `rls.test.ts` due to missing `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` in default env).
- `npx tsc --noEmit`: Passed (`0` errors).
- `npx eslint src/lib/accounts/adjust-balance.ts src/app/actions/transactions.ts src/app/actions/recurring.ts src/lib/__tests__/adjust-account-balance.test.ts src/lib/__tests__/increment-balance-migration.test.ts src/lib/__tests__/rls.test.ts`: Passed (`0` errors, `0` warnings).
- `npm run lint` (full repo): Exited `1` due solely to `5` pre-existing `react-hooks/set-state-in-effect` errors in unrelated UI files (`balance-adjustment-modal.tsx:44`, `dashboard-onboarding.tsx:38`, `financial-health-card.tsx:42`, `profile-client.tsx:64`, `pwa-provider.tsx:54`).

---

## 3. Immediate Deployment Checklist (Next Operator)

1. **Coordinated Deploy + Migration:**
   - Deploy the updated Next.js app (`transactions.ts`, `recurring.ts`, `adjust-balance.ts`) to Vercel.
   - Run `npm run db:migrate` against the target Supabase database to apply `0011_harden_increment_account_balance.sql`.
   - *(Warning: Do not apply `0011` ahead of the app deploy unless brief 3-arg RPC downtime is acceptable.)*
2. **Live Verification (Staging / Local Supabase):**
   - Run `npx tsx --env-file=.env.local --test src/lib/__tests__/rls.test.ts` (with `SUPABASE_SERVICE_ROLE_KEY` set in a safe test environment) to confirm User A cannot invoke `increment_account_balance` on User B's account and that the legacy 3-arg overload is gone.
3. **Note on Unrelated Local Working Tree Changes:**
   - `.serena/project.yml` already had pre-existing local modifications prior to this work; keep or discard separately when committing.

---

## 4. Recommended Next Backlog Items (From Codebase Audit)
1. Wrap `createTransfer`, `payRecurringBill`, and `updateTransaction` balance + ledger writes in single transactional PostgreSQL RPCs (following the `auth.uid()` pattern established in `0011`).
2. Resolve the `5` `react-hooks/set-state-in-effect` ESLint errors so `npm run lint` exits `0`.
3. Block protocol-relative redirects (`//...`, `/\...`) in `src/app/auth/callback/route.ts` and stop `public/sw.js` from caching authenticated SSR HTML routes across sessions.
4. Centralize `Asia/Jakarta` date-boundary helpers in `src/lib/utils.ts` and replace server-UTC `new Date()` / `.toISOString().split("T")[0]` calls.
