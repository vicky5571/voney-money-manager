# ADR-0005: `create_transfer` Subtransaction Idempotency Guard (`0014`)

- **Date:** 2026-12-22
- **Status:** Accepted & Implemented Locally (Option C; Migration `0014` pending remote `db:migrate`)
- **Related Audit:** [audit-remaining-issues.md](../audit-remaining-issues.md) (`P3-1`)
- **Related Spec:** [2026-12-22-create-transfer-idempotency-guard-design.md](../superpowers/specs/2026-12-22-create-transfer-idempotency-guard-design.md)
- **Related Plan:** [2026-12-22-create-transfer-idempotency-guard.md](../superpowers/plans/2026-12-22-create-transfer-idempotency-guard.md)

---

## 1. Context & Operational Problem

In `supabase/migrations/0012_transactional_ledger_rpcs.sql`, `public.create_transfer` performs its offline-retry idempotency `EXISTS` check (`lines 51–63`) **before** acquiring `FOR UPDATE` row locks on the source and destination accounts (`lines 66–71`), and never re-checks `EXISTS` or catches `unique_violation` (`23505`) around mutations.

Real-world failure mode (`docs/audit-remaining-issues.md`, `P3-1`):
- While single-tab offline sync is serialized by `activeSyncPromise` (`src/lib/offline-sync/sync-runner.ts`), two concurrent requests carrying the same deterministic transfer IDs (e.g., two browser tabs syncing the same `localStorage` queue, or a pre-commit HTTP retry) can both pass the pre-lock `EXISTS` check.
- Request A acquires `FOR UPDATE`, updates both balances, inserts `v_out_id` and `v_in_id`, and commits.
- Request B wakes up, updates both balances, hits `23505 unique_violation` on `transactions_pkey`, and rolls back atomically (no double-debit today, but returns an error instead of `{ already_exists: true }`).
- In addition, two distinct edge cases exist if concurrency handling is added naively:
  1. **Partial-rollback double-debit footgun:** Wrapping *only* `INSERT INTO public.transactions` in `BEGIN ... EXCEPTION WHEN unique_violation` in PL/pgSQL rolls back only the inner subtransaction, leaving earlier `UPDATE public.accounts` writes committed (silent double-debit/double-credit).
  2. **Cross-tenant PK collision / fake success:** Returning `already_exists: true` blindly on `unique_violation` without verifying `user_id = v_user_id` would mask another user's primary-key collision and leak row existence.

---

## 2. Options Considered & Trade-Off Matrix

### Option A — Leave As-Is (Accept `P3-1`)
- Keep `0012` unchanged; rely on PostgreSQL transaction rollback on `23505` and retry self-healing on the next sync pass.
- *Pros:* Zero migration churn, zero deploy/DB steps, already safe against balance corruption.
- *Cons:* Rare multi-tab/HTTP-retry race throws a noisy `unique_violation` error; leaves `P3-1` open.

### Option B — Post-Lock `EXISTS` Re-Check Only (`0014`)
- Keep the pre-lock `EXISTS` check (so retries after an account is later archived still return `already_exists: true`), and re-run `EXISTS` immediately after `FOR UPDATE`.
- *Pros:* Zero subtransaction/savepoint overhead; eliminates the race for same-account-pair retries under `READ COMMITTED`; zero double-debit footgun.
- *Cons:* Concurrent calls carrying the same `p_out_tx_id` (or `p_in_tx_id`) across *different* account pairs bypass `FOR UPDATE` serialization and still abort with `23505`.

### Option C — Post-Lock `EXISTS` + Full-Block `EXCEPTION WHEN unique_violation` Guard (`0014`, Chosen)
- Keep the pre-lock `EXISTS` check, re-check `EXISTS` after `FOR UPDATE`, **and** wrap **all** mutating statements (account locks, `categories` select/auto-insert, both `UPDATE public.accounts`, and `INSERT INTO public.transactions`) inside a single `BEGIN ... EXCEPTION WHEN unique_violation` subtransaction block.
- Inside the handler, verify ownership (`EXISTS (... AND user_id = v_user_id)`) before returning `{ already_exists: true }`; otherwise `RAISE;` to propagate any foreign or unexpected unique violation.
- *Pros:* Handles *every* concurrent same-UUID collision (including mismatched account pairs and `p_in_tx_id` collisions), guarantees all-or-nothing rollback on `23505`, prevents cross-tenant PK probing, and keeps the exact `0012` function signature and grants.
- *Cons:* Introduces a PL/pgSQL subtransaction savepoint on every `create_transfer` call; higher maintenance/review bar (future mutations must stay inside the `BEGIN ... EXCEPTION` block); requires a new migration (`0014`) and contract/concurrency testing.

| Dimension | Option A (As-Is) | Option B (Post-Lock `EXISTS`) | Option C (Full-Block `EXCEPTION` — Chosen) |
| :--- | :--- | :--- | :--- |
| **Operational Continuity / Rollback** | High (no migration) | High (same RPC signature) | High (same RPC signature; `0012` untouched) |
| **Complexity & Footgun Risk** | Lowest | Low | Moderate (all writes must stay inside `BEGIN ... EXCEPTION`) |
| **Concurrency Coverage** | Rolls back w/ error | Same-account-pair races | All same-UUID collisions (incl. mismatched pairs / `p_in_tx_id`) |
| **Cross-Tenant Safety** | Safe (`23505` rolls back) | Safe (`user_id = v_user_id`) | Safe (re-raises unless owned by `v_user_id`) |
| **Per-Call DB Overhead** | None | Minimal (1 indexed lookup) | Slight (1 PL/pgSQL subtransaction savepoint) |

---

## 3. Decision & Architectural Invariants

**Chosen:** **Option C** (`supabase/migrations/0014_create_transfer_idempotency_guard.sql`).

This establishes the following invariants:

1. **Preserve `0012` immutability & RPC signature:** Create a new additive migration `0014_create_transfer_idempotency_guard.sql` using `CREATE OR REPLACE FUNCTION public.create_transfer(...)` with the exact `0012` parameter list, `SECURITY DEFINER`, `SET search_path = ''`, schema-qualified objects, internal `auth.uid()` derivation (no `p_user_id`), and `REVOKE ALL` from `PUBLIC`/`anon`/`service_role` + `GRANT EXECUTE` strictly to `authenticated`.
2. **All mutations inside one subtransaction block:** Account `FOR UPDATE` locking, post-lock `EXISTS` re-check, `Transfer` category lookup/insert, both `UPDATE public.accounts` statements, and `INSERT INTO public.transactions` **must** all reside inside the same `BEGIN ... EXCEPTION WHEN unique_violation` block so a caught `23505` rolls back every write together.
3. **Never swallow unowned or unrelated unique violations:** The `EXCEPTION WHEN unique_violation` handler must return `already_exists: true` **only** when a conflicting `p_out_tx_id` / `p_in_tx_id` row is owned by `v_user_id`; otherwise it must `RAISE;`.
4. **Preserve pre-lock `EXISTS` check:** Keep the initial `EXISTS` check prior to `FOR UPDATE` so idempotent retries still succeed even if one of the wallets was archived after the original transfer committed (`ADR-0004`).

---

## 4. Consequences & Rollout Constraints

- **Backward-compatible DB-only migration:** Zero TypeScript caller changes required (`src/lib/transactions/ledger-rpcs.ts` keeps the identical RPC contract).
- **Accepted Maintenance Cost:** Any future edit to `public.create_transfer` must keep all writes strictly inside the `BEGIN ... EXCEPTION WHEN unique_violation` block; enforced via a dedicated static migration contract test (and verified live against a non-production Postgres instance when available).
- **Leave `0012` untouched:** `src/lib/__tests__/transactional-rpcs-migration.test.ts` continues validating `0012_transactional_ledger_rpcs.sql` unmodified.
