# P3-1: `create_transfer` Subtransaction Idempotency Guard (`0014`) — Implementation Plan

**Goal:** Add `supabase/migrations/0014_create_transfer_idempotency_guard.sql` implementing `ADR-0005` Option C (pre-lock `EXISTS` + single `BEGIN ... EXCEPTION WHEN unique_violation` subtransaction wrapping all locks/reads-after-lock/writes + `user_id = v_user_id` ownership verification + `RAISE;`), guarded by a static contract test.  
**Architecture:** Additive SQL-only replacement migration (`0014`) preserving the exact `0012` signature, grants, security attributes, and JSONB return shape. Zero TypeScript caller edits.  
**Tech Stack:** PostgreSQL PL/pgSQL (`SECURITY DEFINER`, `SET search_path = ''`), Node.js native test runner via `tsx` (`tsx --test`).  
**Spec Reference:** [2026-12-22-create-transfer-idempotency-guard-design.md](../specs/2026-12-22-create-transfer-idempotency-guard-design.md)  
**ADR Reference:** [ADR-0005](../../adr/0005-create-transfer-idempotency-guard.md)  
**Handover Reference:** [2026-12-22-create-transfer-idempotency-guard.md](../../handovers/2026-12-22-create-transfer-idempotency-guard.md)

---

## Global Constraints

- Preserve `supabase/migrations/0012_transactional_ledger_rpcs.sql` unmodified (`transactional-rpcs-migration.test.ts` continues validating `0012`).
- Zero `p_user_id` parameter; derive `auth.uid()` internally, `SET search_path = ''`, schema-qualify all objects, validate `'NaN'::numeric`, `REVOKE ALL` from `PUBLIC`/`anon`/`service_role`, `GRANT EXECUTE` strictly to `authenticated`.
- Every write (`INSERT INTO public.categories`, both `UPDATE public.accounts`, `INSERT INTO public.transactions`) plus `FOR UPDATE` locking and post-lock `EXISTS` MUST live inside **one** `BEGIN ... EXCEPTION WHEN unique_violation` block.
- Do **not** run `npm run db:migrate` against `.env.local` automatically without explicit user approval.
- Do **not** touch `src/lib/transactions/ledger-rpcs.ts`, `src/app/actions/transactions.ts`, or `src/lib/offline-sync/`.
- Keep `create-transfer-migration.test.ts` `<= 250 LOC` using `node:test`.

## File Manifest

- **Create / Test:** `src/lib/__tests__/create-transfer-migration.test.ts` (`~95 LOC`, static migration contract test)
- **Create:** `supabase/migrations/0014_create_transfer_idempotency_guard.sql` (`~195 LOC`, `CREATE OR REPLACE FUNCTION public.create_transfer(...)` + grants)
- **Modify:** `docs/audit-remaining-issues.md` (mark `P3-1` implemented locally, remote `0014` `db:migrate` pending)
- **Modify:** `docs/SESSION_STATE.md`, `CHANGELOG.md`, `docs/adr/0005-create-transfer-idempotency-guard.md`, `docs/adr/README.md`, `docs/superpowers/specs/README.md`, `docs/superpowers/plans/README.md`

---

## Task 1 — TDD Contract Test + Migration `0014`

- [x] **Step 1 (RED):** Create `src/lib/__tests__/create-transfer-migration.test.ts` verifying:
  - Exact 7-parameter `public.create_transfer` signature and zero `p_user_id`.
  - `SECURITY DEFINER`, `SET search_path = ''`, `auth.uid()`, `'NaN'::numeric`, `deleted_at IS NULL`, `REVOKE ALL` from `PUBLIC`/`anon`/`service_role`, `GRANT EXECUTE ... TO authenticated`.
  - Pre-lock `EXISTS` check appears **before** the inner `BEGIN` block (omitting `deleted_at IS NULL`).
  - Inside the inner `BEGIN ... EXCEPTION WHEN unique_violation` block, all of the following appear strictly between `BEGIN` and `EXCEPTION`: `FOR UPDATE`, post-lock `EXISTS`, `INSERT INTO public.categories`, **two** `UPDATE public.accounts` statements, and `INSERT INTO public.transactions`.
  - Inside the `EXCEPTION WHEN unique_violation` handler (between `EXCEPTION` and `END;`), `p_out_tx_id IS NOT NULL`, `user_id = v_user_id`, `already_exists`, and `RAISE;` are all present.
- [x] **Step 2 (Verify RED):**
  ```bash
  npx tsx --test src/lib/__tests__/create-transfer-migration.test.ts
  ```
  Expected: fails (`ENOENT` for missing `0014_create_transfer_idempotency_guard.sql`).
- [x] **Step 3 (GREEN):** Create `supabase/migrations/0014_create_transfer_idempotency_guard.sql` from the exact SQL block in `docs/handovers/2026-12-22-create-transfer-idempotency-guard.md`.
- [x] **Step 4 (Verify GREEN):**
  ```bash
  npx tsx --test src/lib/__tests__/create-transfer-migration.test.ts src/lib/__tests__/transactional-rpcs-migration.test.ts
  ```
  Expected: `0` failures (`create-transfer-migration.test.ts` and `transactional-rpcs-migration.test.ts` both green).

## Task 2 — Sync Tracking Docs & Full Local Verification Gates

- [x] **Step 1:** Update `docs/audit-remaining-issues.md` (`P3-1` implemented locally; remote `0014` pending `npm run db:migrate` + non-prod 2-connection test), `docs/SESSION_STATE.md`, `CHANGELOG.md`, `docs/adr/0005-create-transfer-idempotency-guard.md`, `docs/adr/README.md`, `docs/superpowers/specs/README.md`, and `docs/superpowers/plans/README.md`.
- [x] **Step 2:** Run all non-negotiable verification gates:
  ```bash
  npm run drift:check && npm test && npm run lint && npm run build:check
  ```
  Expected: all exit `0`, `drift:check` reports `0` violations and `All 8 *-design.md spec(s) have matching plan files` (`2` legacy warnings only), `npm test` reports `0` failures (explicitly noting the `3` env-gated `rls.test.ts` skips).
- [x] **Step 3:** Confirm via `git status -s` that `0012_transactional_ledger_rpcs.sql` and all TypeScript runtime files are untouched.
- [ ] **Deferred (Manual / Non-Prod):** Apply `0014` via `npm run db:migrate` only after explicit user approval, and run a 2-connection concurrent `create_transfer` rollback smoke test against a non-production Postgres target.
