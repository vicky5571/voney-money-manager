# ADR-0001: Harden `increment_account_balance` RPC & Remove Non-Atomic Fallback

- **Date:** 2026-12-18
- **Status:** Accepted & Implemented in Repo (Pending Coordinated App Deploy + DB Migration `0011`/`0012`)
- **Related Spec/Legacy Copy:** [2026-12-18-harden-increment-account-balance-adr.md](../superpowers/specs/2026-12-18-harden-increment-account-balance-adr.md)
- **Related Plan:** [2026-12-18-harden-increment-account-balance.md](../superpowers/plans/2026-12-18-harden-increment-account-balance.md)

---

## 1. Context & Problem

Migration `0008_atomic_account_balance.sql` introduced `public.increment_account_balance(p_account_id UUID, p_amount NUMERIC, p_user_id UUID)` with `SECURITY DEFINER`, `GRANT EXECUTE ... TO authenticated`, and ownership filtering based purely on caller-supplied `p_user_id`. Over Supabase PostgREST, any authenticated JWT holder could invoke `/rpc/increment_account_balance` with another user's `p_user_id` and `p_account_id` to tamper with cross-tenant balances.

Additionally, `adjustAccountBalanceAtomic` in `src/app/actions/transactions.ts` was exported from a `"use server"` module and silently fell back to a non-atomic `select` -> `update` read-modify-write on RPC error, masking failures and introducing lost-update race conditions.

---

## 2. Options Considered

1. **Option A — Retain 3-Argument Signature `(p_account_id, p_amount, p_user_id)` with `auth.uid()` Guard**
   - *Pros:* Zero-downtime regardless of migration/app deploy order.
   - *Cons:* Leaves a misleading `p_user_id` parameter in the public RPC contract and retains redundant identity plumbing.
2. **Option B — Replace with 2-Argument Signature `(p_account_id, p_amount)` Deriving `auth.uid()` Internally (Chosen)**
   - *Pros:* Eliminates caller identity spoofing surface, sets a clean invariant for all future RPCs (`0012`), and extracts a pure helper (`src/lib/accounts/adjust-balance.ts`) that fails closed on any error.
   - *Cons:* Breaking signature change during switchover—migration `0011` must be applied alongside deploying updated TypeScript callers (`create_transfer`, `pay_recurring_bill`, `update_transaction` in `0012` follow the same rule).

---

## 3. Decision & Architectural Invariants

**Chosen:** **Option B** (implemented in `b7410dc`, hardened with `'NaN'::numeric` guard and `deleted_at IS NULL`).

1. User-facing `SECURITY DEFINER` RPCs never accept `p_user_id`; they derive `auth.uid()` internally and fail closed when `NULL`.
2. New SQL functions set `SET search_path = ''`, schema-qualify all references, `REVOKE ALL` from `PUBLIC`, `anon`, and `service_role`, and grant `EXECUTE` strictly to `authenticated`.
3. Server Actions never swallow RPC errors or fall back to non-atomic read-modify-write updates.
4. Shared database/RPC helpers live under `src/lib/` rather than being exported from `"use server"` files.

---

## 4. Consequences & Deployment Requirement

- Do **not** run `npm run db:migrate` against production ahead of deploying the updated TypeScript bundle (`transactions.ts`, `recurring.ts`, `adjust-balance.ts`, `ledger-rpcs.ts`). Apply `0011` and `0012` together with the Vercel deployment.
