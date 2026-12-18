# ADR: Harden `increment_account_balance` RPC & Remove Non-Atomic Fallback

- **Date:** 2026-12-18
- **Status:** Accepted & Implemented in Repo (Pending Coordinated App Deploy + DB Migration)
- **Related Plan:** [2026-12-18-harden-increment-account-balance.md](../plans/2026-12-18-harden-increment-account-balance.md)

---

## 1. Context

Migration `0008_atomic_account_balance.sql` introduced `public.increment_account_balance(p_account_id UUID, p_amount NUMERIC, p_user_id UUID)` with:

- `SECURITY DEFINER` execution (bypassing PostgreSQL Row-Level Security on `public.accounts`).
- `GRANT EXECUTE ... TO authenticated` (and default PostgreSQL `PUBLIC` execute privileges).
- Ownership filtering based purely on the caller-supplied `p_user_id` parameter (`WHERE id = p_account_id AND user_id = p_user_id`) without verifying `auth.uid()`.

Because Supabase exposes `authenticated` RPCs over PostgREST using the public `NEXT_PUBLIC_SUPABASE_ANON_KEY` and any valid user JWT, an attacker could call `/rpc/increment_account_balance` with another user's `p_user_id` and `p_account_id` to tamper with cross-tenant account balances.

In addition, `adjustAccountBalanceAtomic` in `src/app/actions/transactions.ts` had two structural flaws:

1. It was exported directly from a `"use server"` module while accepting a server `supabase` client parameter.
2. It wrapped the RPC call in a silent `try/catch` fallback that executed a non-atomic `select` -> `update` read-modify-write whenever the RPC errored, masking database/auth failures and reintroducing lost-update race conditions.

---

## 2. Options Considered

### Option A — Retain 3-Argument Signature `(p_account_id, p_amount, p_user_id)` with SQL `auth.uid()` Guard
- Enforce `p_user_id = auth.uid()` inside SQL unless `auth.role() = 'service_role'`.
- **Pros:** Backward-compatible during deployment; zero-downtime regardless of migration/app deploy ordering.
- **Cons:** Leaves a misleading `p_user_id` parameter in the public RPC contract, requires ongoing `service_role` conditional branching in SQL, and retains redundant `userId` plumbing in `adjustAccountBalanceAtomic`.

### Option B — Replace with 2-Argument Signature `(p_account_id, p_amount)` Deriving `auth.uid()` Internally (Chosen)
- Drop `(UUID, NUMERIC, UUID)` and replace with `public.increment_account_balance(p_account_id UUID, p_amount NUMERIC)`.
- Derive `v_user_id := auth.uid()` inside SQL (failing closed when `NULL`), require `p_amount IS NOT NULL`, filter `AND deleted_at IS NULL`, set `SET search_path = ''`, revoke `EXECUTE` from `PUBLIC`, `anon`, and `service_role`, and grant `EXECUTE` strictly to `authenticated`.
- Extract `adjustAccountBalanceAtomic(supabase, accountId, delta)` into `src/lib/accounts/adjust-balance.ts` and propagate RPC errors explicitly.
- **Pros:** Eliminates redundant identity parameters, removes `service_role` branching complexity, sets a clean security invariant for all future user-facing RPCs, and decouples internal balance adjustment from `"use server"` exports.
- **Cons:** Breaking RPC signature change during deployment—if `0011` is applied before the updated Next.js app bundle is deployed, legacy 3-argument calls fail until the app deploy finishes.

---

## 3. Decision & Architectural Invariants

**Chosen:** **Option B**.

This establishes the following project invariants for all future database RPCs (aligned with `AGENTS.md`):

1. **User-facing RPCs never accept `p_user_id`:** Any `SECURITY DEFINER` function exposed to `authenticated` must derive `auth.uid()` internally and fail closed when `auth.uid() IS NULL`.
2. **Explicit privilege revocation:** New SQL functions must explicitly `REVOKE ALL ... FROM PUBLIC, anon` and grant `EXECUTE` only to intended roles, using `SET search_path = ''` and schema-qualified object names (`public.accounts`, `auth.uid()`).
3. **No silent non-atomic fallbacks:** Server Actions and helpers must never swallow RPC errors or fall back to read-modify-write balance updates.
4. **No internal helpers exported from `"use server"` files:** Shared database/RPC helpers belong under `src/lib/` rather than exported from Server Action modules.

---

## 4. Consequences & Deployment Requirement

- **Required Deploy Sequence:** Because `supabase/migrations/0011_harden_increment_account_balance.sql` drops the 3-argument overload, do **not** run `npm run db:migrate` against production ahead of deploying the updated TypeScript callers (`src/app/actions/transactions.ts` and `src/app/actions/recurring.ts`). Apply the migration alongside the application deployment (or immediately after putting the app in maintenance / accepting the brief switchover window).
- **Future Work Unblocked:** Subsequent transactional RPC migrations for `createTransfer`, `payRecurringBill`, and `updateTransaction` should follow this exact `auth.uid()`-derived pattern.
