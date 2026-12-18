# Harden `increment_account_balance` RPC (Option B) Implementation Plan

> **For agentic workers:** Follow TDD (red-green-refactor) task-by-task. Steps use checkbox (`- [ ]`) tracking.

**Goal:** Eliminate cross-tenant balance tampering in `increment_account_balance` by moving to a 2-argument `auth.uid()`-enforced PostgreSQL RPC and removing the silent non-atomic fallback in TypeScript.

**Architecture:** Extract `adjustAccountBalanceAtomic` out of `"use server"` `src/app/actions/transactions.ts` into a pure server helper `src/lib/accounts/adjust-balance.ts` that accepts a minimal Supabase RPC client interface, calls the hardened 2-argument `increment_account_balance(p_account_id, p_amount)` RPC, and propagates errors explicitly. Add migration `supabase/migrations/0011_harden_increment_account_balance.sql` to drop the insecure 3-argument overload, enforce `auth.uid()` ownership and `deleted_at IS NULL`, and lock down `EXECUTE` grants to `authenticated` only.

**Tech Stack:** PostgreSQL (Supabase RPC), TypeScript strict mode, Node.js native test runner via `tsx --test`.

**Spec:** [2026-12-18-harden-increment-account-balance-adr.md](../specs/2026-12-18-harden-increment-account-balance-adr.md) (Option B: `increment_account_balance(p_account_id, p_amount)` deriving `auth.uid()` + remove silent fallback in `adjustAccountBalanceAtomic`).

## Global Constraints

- Follow `AGENTS.md`: strict TypeScript (no `any`), `@/` import aliases, `node:test` + `node:assert/strict` for unit tests, never swallow RPC errors.
- Do NOT execute `npm run db:migrate` against the remote database from this session without deploying matching TypeScript callers together (Option B drops the 3-arg overload).

---

### Task 1: Extract & Harden `adjustAccountBalanceAtomic` (TDD)

**Files:**
- Create: `src/lib/accounts/adjust-balance.ts`
- Test: `src/lib/__tests__/adjust-account-balance.test.ts`

**Interfaces:**
- Produces: `adjustAccountBalanceAtomic(supabase: RpcCapableClient, accountId: string, delta: number): Promise<number>`

- [x] **Step 1: Write the failing unit test**

Create `src/lib/__tests__/adjust-account-balance.test.ts` testing:
1. Calls `increment_account_balance` with strictly `{ p_account_id, p_amount }` (no `p_user_id`) and returns numeric result.
2. Rejects empty `accountId` or non-finite `delta` (`NaN`, `Infinity`) without calling `rpc`.
3. Propagates `rpcError` instead of falling back to table reads/writes.
4. Propagates thrown exceptions from `rpc` instead of swallowing them.
5. Throws if `rpc` returns `null` / `undefined` / non-numeric `data`.

- [x] **Step 2: Run test to verify it fails (RED)**

Run: `npm test -- src/lib/__tests__/adjust-account-balance.test.ts`
Expected: FAIL because `@/lib/accounts/adjust-balance` does not exist yet.

- [x] **Step 3: Implement minimal `adjustAccountBalanceAtomic`**

Create `src/lib/accounts/adjust-balance.ts` validating `accountId` & finite `delta`, calling `supabase.rpc("increment_account_balance", { p_account_id: accountId, p_amount: delta })`, throwing on `error` or invalid `data`, and returning `Number(data)`.

- [x] **Step 4: Run test to verify it passes (GREEN)**

Run: `npm test -- src/lib/__tests__/adjust-account-balance.test.ts`
Expected: PASS (5/5 tests).

---

### Task 2: Add Hardened SQL Migration & RLS Verification Test (TDD)

**Files:**
- Create: `supabase/migrations/0011_harden_increment_account_balance.sql`
- Test: `src/lib/__tests__/increment-balance-migration.test.ts`
- Modify: `src/lib/__tests__/rls.test.ts`

- [x] **Step 1: Write the failing migration contract test**

Create `src/lib/__tests__/increment-balance-migration.test.ts` asserting `0011_harden_increment_account_balance.sql`:
1. Drops `public.increment_account_balance(UUID, NUMERIC, UUID)`.
2. Defines `public.increment_account_balance(p_account_id UUID, p_amount NUMERIC)` with `SECURITY DEFINER`, `SET search_path = ''`, `auth.uid()`, `deleted_at IS NULL`, and no `p_user_id`.
3. Revokes `EXECUTE` from `PUBLIC`, `anon`, and `service_role`, and grants `EXECUTE` only to `authenticated`.

- [x] **Step 2: Run test to verify it fails (RED)**

Run: `npm test -- src/lib/__tests__/increment-balance-migration.test.ts`
Expected: FAIL because `0011_harden_increment_account_balance.sql` does not exist yet.

- [x] **Step 3: Write `0011_harden_increment_account_balance.sql` and update `rls.test.ts`**

Create `supabase/migrations/0011_harden_increment_account_balance.sql` and add cross-tenant `increment_account_balance` test coverage in `src/lib/__tests__/rls.test.ts` (executed when `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` are provided).

- [x] **Step 4: Run test to verify it passes (GREEN)**

Run: `npm test -- src/lib/__tests__/increment-balance-migration.test.ts`
Expected: PASS.

---

### Task 3: Update Callers in `transactions.ts` and `recurring.ts`

**Files:**
- Modify: `src/app/actions/transactions.ts`
- Modify: `src/app/actions/recurring.ts`

- [x] **Step 1: Update `src/app/actions/transactions.ts`**

Import `adjustAccountBalanceAtomic` from `@/lib/accounts/adjust-balance`, remove the local definition from `"use server"` `transactions.ts`, and update all 6 call sites (`createTransaction`, `settleTransaction`, `updateTransaction` x2, `deleteTransaction`, `createTransfer` x2) to omit the `user.id` argument.

- [x] **Step 2: Update `src/app/actions/recurring.ts`**

Import `adjustAccountBalanceAtomic` from `@/lib/accounts/adjust-balance` and update `payRecurringBill` to omit `user.id`.

- [x] **Step 3: Verify no remaining 4-arg calls or `p_user_id` references**

Run grep across `src/` for `adjustAccountBalanceAtomic` and `p_user_id`.

---

### Task 4: Full Verification Gate

- [x] **Step 1: Run test suite** — `npm test`
- [x] **Step 2: Run TypeScript typecheck** — `npx tsc --noEmit`
- [x] **Step 3: Run ESLint** — targeted lint on modified files (`npx eslint ...`) and full `npm run lint` to confirm zero regressions introduced.
