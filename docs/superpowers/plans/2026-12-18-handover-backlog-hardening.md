# Handover Backlog & Ledger Hardening Implementation Plan

> **For agentic workers:** Follow TDD (red-green-refactor) task-by-task. Steps use checkbox (`- [ ]`) tracking.

**Goal:** Implement all four recommended backlog items from [2026-12-18-harden-increment-account-balance.md](../../handovers/2026-12-18-harden-increment-account-balance.md) plus polish the two minor schema/SQL gaps found during Option B review.

**Architecture:** Move multi-step ledger/balance writes (`createTransfer`, `payRecurringBill`, `updateTransaction`) into single atomic `SECURITY DEFINER` PostgreSQL RPCs in migration `0012` called via pure TypeScript helpers under `src/lib/`. Replace synchronous `setState` in `useEffect` calls with `useSyncExternalStore` / `<Suspense>`-wrapped `useSearchParams`. Harden auth redirect path sanitization and restrict `public/sw.js` strictly to static assets with sign-out cache purging. Centralize `Asia/Jakarta` calendar date helpers in `src/lib/utils.ts` and eliminate server-UTC date drift.

**Tech Stack:** PostgreSQL (Supabase RPC), Next.js 16.3.1 (App Router, React 19.2.8), TypeScript strict mode, Zod v4, Node.js native test runner via `tsx --test`.

**Spec / Handover:** [2026-12-18-harden-increment-account-balance.md](../../handovers/2026-12-18-harden-increment-account-balance.md)

## Global Constraints

- Follow `AGENTS.md`: strict TypeScript (no `any`), `@/` import aliases, `node:test` + `node:assert/strict` for unit tests, never swallow RPC errors, keep `"use server"` files free of exported internal helpers.
- Do NOT execute `npm run db:migrate` against the remote database from this session ahead of deploying updated TypeScript callers (`0011` and `0012` ship together with the updated Next.js app).
- Every `SECURITY DEFINER` SQL RPC exposed to `authenticated` MUST derive `auth.uid()` internally, check `IS NOT NULL` and `<> 'NaN'::numeric` where numeric, set `SET search_path = ''`, schema-qualify objects, filter `deleted_at IS NULL`, and revoke `EXECUTE` from `PUBLIC`, `anon`, and `service_role`.
- Verify `npm test`, `npx tsc --noEmit`, `npm run lint`, and `npm run build` exit `0` after all changes.

---

### Task 1: Polish Option B (`0011` NaN Guard + `accounts.deletedAt` Schema Sync)

**Files:**
- Modify: `supabase/migrations/0011_harden_increment_account_balance.sql`
- Modify: `src/lib/__tests__/increment-balance-migration.test.ts`
- Modify: `src/lib/db/schema.ts`
- Modify: `docs/architecture-system-invariants.md`

- [x] **Step 1: Add failing migration contract assertion for `'NaN'::numeric` rejection**
  Update `src/lib/__tests__/increment-balance-migration.test.ts` to assert `0011_harden_increment_account_balance.sql` checks `p_amount = 'NaN'::numeric`.
- [x] **Step 2: Run test to verify it fails (RED)**
  Run: `npm test -- src/lib/__tests__/increment-balance-migration.test.ts`
- [x] **Step 3: Update `0011`, `schema.ts`, and `architecture-system-invariants.md`**
  - In `supabase/migrations/0011_harden_increment_account_balance.sql`, reject `p_amount IS NULL OR p_amount = 'NaN'::numeric`.
  - In `src/lib/db/schema.ts`, add `deletedAt: timestamp('deleted_at', { withTimezone: true })` to `accounts` (matching `0005_heavy_rocks.sql`).
  - In `docs/architecture-system-invariants.md`, update `Account` row in the scoping matrix to reflect `Yes (deleted_at)` and `idx_accounts_deleted_null`.
- [x] **Step 4: Run test to verify it passes (GREEN)**
  Run: `npm test -- src/lib/__tests__/increment-balance-migration.test.ts`

---

### Task 2: Transactional PostgreSQL RPCs (`create_transfer`, `pay_recurring_bill`, `update_transaction`)

**Files:**
- Create: `supabase/migrations/0012_transactional_ledger_rpcs.sql`
- Create: `src/lib/transactions/ledger-rpcs.ts`
- Create: `src/lib/__tests__/transactional-rpcs-migration.test.ts`
- Create: `src/lib/__tests__/ledger-rpcs.test.ts`
- Modify: `src/lib/__tests__/rls.test.ts`
- Modify: `src/app/actions/transactions.ts`
- Modify: `src/app/actions/recurring.ts`

**Interfaces:**
- SQL RPCs in `0012`:
  - `public.create_transfer(p_from_account_id UUID, p_to_account_id UUID, p_amount NUMERIC, p_transaction_date DATE, p_note TEXT DEFAULT NULL, p_out_tx_id UUID DEFAULT NULL, p_in_tx_id UUID DEFAULT NULL) RETURNS JSONB`
  - `public.pay_recurring_bill(p_bill_id UUID, p_paid_date DATE DEFAULT NULL) RETURNS JSONB`
  - `public.update_transaction(p_transaction_id UUID, p_type TEXT, p_amount NUMERIC, p_category_id UUID, p_account_id UUID, p_transaction_date DATE, p_note TEXT DEFAULT NULL, p_is_settled BOOLEAN DEFAULT NULL) RETURNS JSONB`
- TypeScript helpers in `src/lib/transactions/ledger-rpcs.ts`:
  - `createTransferAtomic(supabase: RpcCapableClient, input: CreateTransferRpcInput): Promise<CreateTransferRpcResult>`
  - `payRecurringBillAtomic(supabase: RpcCapableClient, billId: string, paidDate?: string): Promise<PayRecurringBillRpcResult>`
  - `updateTransactionAtomic(supabase: RpcCapableClient, input: UpdateTransactionRpcInput): Promise<UpdateTransactionRpcResult>`

- [x] **Step 1: Write failing SQL contract and RPC helper unit tests (RED)**
  - `src/lib/__tests__/transactional-rpcs-migration.test.ts`: asserts `0012` defines all 3 `SECURITY DEFINER` RPCs with `SET search_path = ''`, `auth.uid()`, `deleted_at IS NULL`, `FOR UPDATE` locking, `'NaN'::numeric` validation, `public.advance_recurring_next_due`, no `p_user_id`, and `REVOKE ALL` from `PUBLIC`/`anon`/`service_role` + `GRANT EXECUTE` to `authenticated`.
  - `src/lib/__tests__/ledger-rpcs.test.ts`: tests parameter normalization (`fromCents(toCents(...))`), pre-RPC validation (same account, non-positive/non-finite amount, empty IDs), idempotency passthrough, and explicit error propagation for all 3 helpers.
- [x] **Step 2: Run tests to verify RED**
  Run: `npm test -- src/lib/__tests__/transactional-rpcs-migration.test.ts src/lib/__tests__/ledger-rpcs.test.ts`
- [x] **Step 3: Write `0012_transactional_ledger_rpcs.sql` and `src/lib/transactions/ledger-rpcs.ts`**
- [x] **Step 4: Update `createTransfer`, `updateTransaction` in `src/app/actions/transactions.ts` and `payRecurringBill` in `src/app/actions/recurring.ts`**, plus extend `src/lib/__tests__/rls.test.ts` with cross-tenant isolation tests for the 3 new RPCs.
- [x] **Step 5: Run tests to verify GREEN**
  Run: `npm test -- src/lib/__tests__/transactional-rpcs-migration.test.ts src/lib/__tests__/ledger-rpcs.test.ts`

---

### Task 3: Resolve All 5 `react-hooks/set-state-in-effect` ESLint Errors

**Files:**
- Create: `src/lib/hooks/use-offline-queue-count.ts`
- Modify: `src/components/balance-adjustment-modal.tsx`
- Modify: `src/components/profile-client.tsx`
- Modify: `src/components/pwa-provider.tsx`
- Modify: `src/components/dashboard-onboarding.tsx`
- Modify: `src/components/financial-health-card.tsx`

- [x] **Step 1: Create shared `useOfflineQueueCount` external store hook**
  Uses `useSyncExternalStore` subscribing to `voney:offline-queue-updated`, `voney:offline-synced`, and `storage`, returning `0` on server snapshot and `getOfflineQueueCount()` on client snapshot.
- [x] **Step 2: Refactor the 5 components to eliminate synchronous `setState` in `useEffect`**
  - `balance-adjustment-modal.tsx` and `profile-client.tsx`: use `useOfflineQueueCount()`.
  - `pwa-provider.tsx`: use `useOfflineQueueCount()`, plus `useSyncExternalStore` for `isOnline`, `isIOS`, and `isStandalone`; keep `useEffect` only for side effects and event listeners (`beforeinstallprompt`, `online` sync trigger, `voney:offline-queue-updated` store rehydration, SW registration).
  - `dashboard-onboarding.tsx`: replace `useEffect` + `useState` with `<Suspense fallback={null}>`-wrapped `useSearchParams()` reader.
  - `financial-health-card.tsx`: replace `useEffect` + `localStorage` `setState` with `useSyncExternalStore` (`voney_savings_target_pct` + `voney:savings-target-updated` + `storage`, server snapshot `20`).
- [x] **Step 3: Run `npm run lint` to verify 0 errors across the entire repo**
  Run: `npm run lint`

---

### Task 4: Harden Auth Callback Redirects & Service Worker Static-Only Caching

**Files:**
- Create: `src/lib/auth/redirect.ts`
- Create: `src/lib/__tests__/auth-redirect.test.ts`
- Create: `src/lib/__tests__/sw-contract.test.ts`
- Modify: `src/app/auth/callback/route.ts`
- Modify: `public/sw.js`
- Modify: `src/components/profile-client.tsx`

- [x] **Step 1: Write failing tests for `sanitizeRedirectPath` and `public/sw.js` contract (RED)**
  - `src/lib/__tests__/auth-redirect.test.ts`: tests relative paths with query/hash, rejects `//evil.com`, `/\evil.com`, `///evil.com`, `https://evil.com`, `javascript:alert(1)`, control characters, whitespace-prefixed bypasses, null/empty.
  - `src/lib/__tests__/sw-contract.test.ts`: asserts `public/sw.js` does not include `'/'` in `STATIC_ASSETS`, skips `navigate` / `_rsc` / `RSC` / `text/html` caching, enforces same-origin static-only caching, and handles `CLEAR_USER_CACHES` message.
- [x] **Step 2: Run tests to verify RED**
  Run: `npm test -- src/lib/__tests__/auth-redirect.test.ts src/lib/__tests__/sw-contract.test.ts`
- [x] **Step 3: Implement `sanitizeRedirectPath`, update `src/app/auth/callback/route.ts`, harden `public/sw.js`, and purge caches on sign-out in `src/components/profile-client.tsx`**
- [x] **Step 4: Run tests to verify GREEN**
  Run: `npm test -- src/lib/__tests__/auth-redirect.test.ts src/lib/__tests__/sw-contract.test.ts`

---

### Task 5: Centralize `Asia/Jakarta` Date-Boundary Helpers & Eliminate UTC Drift

**Files:**
- Modify: `src/lib/utils.ts`
- Modify: `src/lib/__tests__/utils.test.ts`
- Modify: `src/lib/financial-health.ts`
- Modify: `src/lib/__tests__/financial-health.test.ts`
- Modify: `src/lib/validations/budget.ts`
- Modify: `src/lib/store/use-app-store.ts`
- Modify: `src/app/actions/dashboard.ts`
- Modify: `src/app/actions/transactions.ts`
- Modify: `src/app/actions/budgets.ts`
- Modify: `src/app/actions/accounts.ts`
- Modify: `src/app/(main)/budgets/page.tsx`
- Modify: `src/app/(main)/transactions/page.tsx`
- Modify: `src/app/(main)/add/page.tsx`
- Modify: `src/app/(main)/transactions/[id]/edit/page.tsx`
- Modify: `src/components/dashboard-client.tsx`
- Modify: `src/components/budgets-client.tsx`
- Modify: `src/components/budget-progress.tsx`
- Modify: `src/components/budget-detail-client.tsx`
- Modify: `src/components/transaction-item.tsx`
- Modify: `src/components/transaction-detail-sheet.tsx`
- Modify: `src/components/recurring-bills-client.tsx`

- [x] **Step 1: Add failing unit tests in `src/lib/__tests__/utils.test.ts` for `Asia/Jakarta` helpers (RED)**
  Test `getJakartaDateParts`, `getJakartaToday`, `getJakartaMonthRange`, `getDaysInCalendarMonth`, `addDaysToDateString`, `diffCalendarDays`, `formatCalendarDate`, `formatDate`, and `getGreeting` across UTC boundary timestamps (e.g. `2026-12-31T18:00:00.000Z` -> `2027-01-01` in `Asia/Jakarta`, midnight hour `00:15` Jakarta -> `"Good night"`).
- [x] **Step 2: Run test to verify RED**
  Run: `npm test -- src/lib/__tests__/utils.test.ts`
- [x] **Step 3: Implement helpers in `src/lib/utils.ts` and replace server-UTC `new Date()` / `.toISOString().split("T")[0]` date-boundary calls across actions, pages, store, and components**
- [x] **Step 4: Run tests to verify GREEN**
  Run: `npm test -- src/lib/__tests__/utils.test.ts src/lib/__tests__/financial-health.test.ts`

---

### Task 6: Full Verification Gate

- [x] **Step 1: Run full unit/contract test suite** — `npm test`
- [x] **Step 2: Run TypeScript typecheck** — `npx tsc --noEmit`
- [x] **Step 3: Run full ESLint** — `npm run lint` (`0` errors)
- [x] **Step 4: Run production build** — `npm run build` (`0` errors)
