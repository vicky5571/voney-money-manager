# P3-1: `create_transfer` Subtransaction Idempotency Guard (`0014`) — Design Spec

**Date:** 2026-12-22  
**Status:** Implemented Locally (`0014` pending remote `db:migrate`)  
**Audit Ref:** `P3-1` in `docs/audit-remaining-issues.md`  
**Related ADR:** [ADR-0005](../../adr/0005-create-transfer-idempotency-guard.md) (Option C)  
**Related Plan:** [2026-12-22-create-transfer-idempotency-guard.md](../plans/2026-12-22-create-transfer-idempotency-guard.md)

---

## 1. Executive Summary & Goal

Eliminate the rare concurrency race (`P3-1`) in `public.create_transfer(...)` where two simultaneous requests carrying the same deterministic transfer ID (`p_out_tx_id`, `p_in_tx_id`) both pass the pre-lock `EXISTS` check in `0012_transactional_ledger_rpcs.sql`, causing the second call to abort with PostgreSQL `23505 unique_violation` instead of returning `{ already_exists: true }`.

Per `ADR-0005` (**Option C**), add `supabase/migrations/0014_create_transfer_idempotency_guard.sql` to replace `public.create_transfer(...)` with the **exact same signature, grants, and return shape**:
1. Preserve the pre-lock `EXISTS` check (so retries after an account is later archived under `ADR-0004` still succeed idempotently).
2. Wrap **all** mutating statements (`FOR UPDATE` account locks, post-lock `EXISTS` re-check, `Transfer` category lookup/insert, both `UPDATE public.accounts` statements, and `INSERT INTO public.transactions`) inside **one** `BEGIN ... EXCEPTION WHEN unique_violation` subtransaction block.
3. On `unique_violation`, return `{ already_exists: true }` **only** when `p_out_tx_id IS NOT NULL` and a row with `id = p_out_tx_id AND user_id = v_user_id` exists; otherwise `RAISE;` so foreign PK collisions, `p_in_tx_id`-only mismatches, or unexpected unique errors always fail closed.

## 2. UX Flow (if user-facing)

No UI changes. When two tabs or an HTTP retry fire `createTransfer` concurrently with the same deterministic offline transfer ID:
- First request commits both ledger legs and returns `{ already_exists: false, out_tx_id, in_tx_id }`.
- Second request returns `{ already_exists: true, out_tx_id, in_tx_id }` cleanly (no error toast, no redundant retry cycle, no double-debit).
- Single-tab normal transfers (`p_out_tx_id = NULL`) and single-tab offline sync (`activeSyncPromise`) behave identically to `0012`.

## 3. SSOT Schema / Type Changes

None. `src/lib/db/schema.ts`, `src/lib/validations/`, and `src/lib/transactions/ledger-rpcs.ts` are untouched.

## 4. SQL Migration / RLS / RPC Contracts

### File: `supabase/migrations/0014_create_transfer_idempotency_guard.sql`
- **Immutable `0012`:** Do **not** edit `supabase/migrations/0012_transactional_ledger_rpcs.sql`.
- **Signature (identical to `0012`):**
  ```sql
  public.create_transfer(
    p_from_account_id UUID,
    p_to_account_id UUID,
    p_amount NUMERIC,
    p_transaction_date DATE,
    p_note TEXT DEFAULT NULL,
    p_out_tx_id UUID DEFAULT NULL,
    p_in_tx_id UUID DEFAULT NULL
  ) RETURNS JSONB
  ```
- **Security attributes (mandatory):**
  - `LANGUAGE plpgsql`, `SECURITY DEFINER`, `SET search_path = ''`
  - All objects schema-qualified (`public.accounts`, `public.categories`, `public.transactions`, `pg_catalog.gen_random_uuid()`)
  - Derives `v_user_id := auth.uid()` internally (no `p_user_id`); fails closed when `NULL`
  - Validates `p_from_account_id <> p_to_account_id`, `p_amount` non-null / `<> 'NaN'::numeric` / `> 0`, `p_transaction_date IS NOT NULL`, and `p_out_tx_id <> p_in_tx_id` when both non-null
  - `REVOKE ALL` from `PUBLIC`, `anon`, and `service_role`; `GRANT EXECUTE` strictly to `authenticated`
- **Critical Subtransaction Placement:**
  ```sql
  -- 1. Pre-lock idempotency check (handles retries after account archive)
  IF p_out_tx_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.transactions
    WHERE id = p_out_tx_id AND user_id = v_user_id
  ) THEN
    RETURN jsonb_build_object(
      'already_exists', true,
      'out_tx_id', p_out_tx_id,
      'in_tx_id', p_in_tx_id
    );
  END IF;

  -- 2. ALL locks + reads-after-lock + ALL mutations inside ONE subtransaction block
  BEGIN
    -- Lock accounts in deterministic UUID order (ORDER BY id FOR UPDATE)
    -- Re-check EXISTS on p_out_tx_id AND user_id = v_user_id (handles same-account-pair races without 23505)
    -- Verify v_from_name and v_to_name (deleted_at IS NULL)
    -- Resolve or insert 'Transfer' category
    -- UPDATE public.accounts (debit from)
    -- UPDATE public.accounts (credit to)
    -- INSERT INTO public.transactions (v_out_id, v_in_id)
    RETURN jsonb_build_object(
      'already_exists', false,
      'out_tx_id', v_out_id,
      'in_tx_id', v_in_id
    );
  EXCEPTION WHEN unique_violation THEN
    IF p_out_tx_id IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.transactions
      WHERE id = p_out_tx_id AND user_id = v_user_id
    ) THEN
      RETURN jsonb_build_object(
        'already_exists', true,
        'out_tx_id', p_out_tx_id,
        'in_tx_id', p_in_tx_id
      );
    END IF;
    RAISE;
  END;
  ```
- **Soft-delete interaction:** `EXISTS` checks intentionally omit `deleted_at IS NULL` so stale offline retries never recreate or re-debit a transfer that the user already soft-deleted.

## 5. Pure Logic Function Signatures

None. No new `src/lib/` runtime modules are added (only a static migration contract test under `src/lib/__tests__/create-transfer-migration.test.ts`).

## 6. State Machine / Failure & Recovery Modes

| Scenario | Pre-Lock `EXISTS` | Inside `BEGIN ... END` | Outcome |
| :--- | :--- | :--- | :--- |
| Normal transfer (`p_out_tx_id = NULL`) | Skipped | Locks -> category -> debits/credits -> inserts both rows | `{ already_exists: false, out_tx_id, in_tx_id }` |
| Retry after commit (even if account later archived) | `true` (`user_id = v_user_id`) | Not entered | `{ already_exists: true, out_tx_id, in_tx_id }` |
| Retry after user soft-deleted synced transfer | `true` (no `deleted_at` filter) | Not entered | `{ already_exists: true }` — no re-debit/recreate |
| Concurrent duplicate, same account pair, same `p_out_tx_id` | Both `false` | Call B waits on `FOR UPDATE`, hits post-lock `EXISTS = true` | Call A commits; Call B returns `{ already_exists: true }` (no `23505`) |
| Concurrent duplicate, different account pairs, same `p_out_tx_id` | Both `false` | Call B hits `23505` on `INSERT`; subtransaction rolls back category + both `UPDATE`s + `INSERT`; handler finds `id = p_out_tx_id AND user_id = v_user_id` | Call A commits; Call B returns `{ already_exists: true }`; zero double-debit |
| Cross-tenant PK replay (User B sends User A's `p_out_tx_id` or `p_in_tx_id`) | `false` | Hits `23505`; subtransaction rolls back all writes; handler `EXISTS (... AND user_id = v_user_id)` is `false` -> `RAISE;` | Error propagated; zero balance change; zero cross-tenant leak |
| `p_out_tx_id = NULL` and `p_in_tx_id` collides with existing owned row | Skipped | Hits `23505`; subtransaction rolls back all writes; `p_out_tx_id IS NOT NULL` is `false` -> `RAISE;` | Error propagated; never returns fake rolled-back `v_out_id` |
| Unrelated `unique_violation` (e.g., future index) | `false` | Subtransaction rolls back all writes; handler `EXISTS` is `false` -> `RAISE;` | Error propagated cleanly |
| `p_amount` `NULL` / `'NaN'` / `<= 0` or `auth.uid()` `NULL` | Not reached | Not reached | `RAISE EXCEPTION` before any read/lock |

## 7. Acceptance Criteria & Non-Goals

### Acceptance Criteria
- [x] `supabase/migrations/0014_create_transfer_idempotency_guard.sql` exists and preserves `0012_transactional_ledger_rpcs.sql` unmodified.
- [x] `public.create_transfer` keeps the exact 7-parameter signature, `SECURITY DEFINER`, `SET search_path = ''`, `auth.uid()` guard, `'NaN'::numeric` guard, schema-qualified names, and `REVOKE ALL` / `GRANT EXECUTE TO authenticated`.
- [x] Pre-lock `EXISTS` check remains present before `BEGIN`.
- [x] `FOR UPDATE`, post-lock `EXISTS` re-check, `INSERT INTO public.categories`, both `UPDATE public.accounts`, and `INSERT INTO public.transactions` all occur **inside** the single `BEGIN ... EXCEPTION WHEN unique_violation` block (verified by positional slice test in `create-transfer-migration.test.ts`).
- [x] `EXCEPTION WHEN unique_violation` checks `p_out_tx_id IS NOT NULL AND EXISTS (... id = p_out_tx_id AND user_id = v_user_id)` and executes `RAISE;` otherwise.
- [x] `src/lib/__tests__/create-transfer-migration.test.ts` passes under `npm test`; `npm run drift:check`, `npm test`, `npm run lint`, and `npm run build:check` all exit `0`.
- [x] `docs/audit-remaining-issues.md`, `docs/SESSION_STATE.md`, and `CHANGELOG.md` record `0014` as implemented locally (remote `npm run db:migrate` pending user approval/execution).

### Non-Goals
- Do **not** run `npm run db:migrate` against `.env.local` automatically (requires explicit user confirmation).
- Do **not** modify `0012_transactional_ledger_rpcs.sql` or `transactional-rpcs-migration.test.ts`.
- Do **not** modify `pay_recurring_bill`, `update_transaction`, or any TypeScript caller (`ledger-rpcs.ts`, `transactions.ts`, `offline-sync/`).
- Do **not** run destructive 2-connection race tests against production Supabase.

## 8. Verification Checklist

- [x] `npx tsx --test src/lib/__tests__/create-transfer-migration.test.ts` (RED before `0014`, GREEN after `0014`).
- [x] `npx tsx --test src/lib/__tests__/transactional-rpcs-migration.test.ts` (still passes; `0012` untouched).
- [x] `npm run drift:check` (0 violations, Check 1 confirms no `p_user_id` in `>= 0011`, Check 4 confirms spec-plan pairing).
- [x] `npm test`, `npm run lint`, `npm run build:check` (all exit `0`, explicitly noting env-gated `rls.test.ts` skips).
- [ ] Live non-prod verification note: run a 2-connection concurrent `create_transfer` check against a staging/non-prod Postgres target before closing runtime verification.
