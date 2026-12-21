# Handover: P3-1 — `create_transfer` Subtransaction Idempotency Guard (`0014`)

**Date:** 2026-12-22  
**Status:** Implemented Locally (`0014` pending remote `db:migrate`; Do NOT run `npm run db:migrate` without explicit user approval)  
**ADR:** `docs/adr/0005-create-transfer-idempotency-guard.md`  
**Spec:** `docs/superpowers/specs/2026-12-22-create-transfer-idempotency-guard-design.md`  
**Plan:** `docs/superpowers/plans/2026-12-22-create-transfer-idempotency-guard.md`  
**Baseline Commit:** `240ef33` (`vicky`)

---

## 1. File Map

| File Path | Action | One-Line Purpose |
| :--- | :--- | :--- |
| `src/lib/__tests__/create-transfer-migration.test.ts` | Create | Static contract test verifying `0014` signature, grants, subtransaction containment, ownership check, and `RAISE;` |
| `supabase/migrations/0014_create_transfer_idempotency_guard.sql` | Create | Replaces `public.create_transfer(...)` with `ADR-0005` Option C subtransaction idempotency guard |
| `docs/audit-remaining-issues.md` | Modify | Mark `P3-1` implemented locally (remote `0014` pending `db:migrate`) |
| `docs/SESSION_STATE.md` | Modify | Record `P3-1` / `0014` implemented locally; keep remote `db:migrate` + live race test pending |
| `CHANGELOG.md` | Modify | Log `fix(db)` entry referencing `ADR-0005`, Spec, Plan, and observed gate outputs |
| `docs/adr/0005-create-transfer-idempotency-guard.md`, `docs/adr/README.md`, `docs/superpowers/specs/README.md`, `docs/superpowers/plans/README.md` | Modify | Update statuses to Implemented Locally (`0014` pending remote `db:migrate`) |

---

## 2. Exact Current Code Snippet (`0012` lines 51–171)

In `supabase/migrations/0012_transactional_ledger_rpcs.sql` (**DO NOT EDIT `0012`**), `create_transfer` currently runs `EXISTS` only before `FOR UPDATE` with no inner `BEGIN ... EXCEPTION`:

```sql
  -- Idempotency check for offline sync retries before mutating balances
  IF p_out_tx_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.transactions
    WHERE id = p_out_tx_id
      AND user_id = v_user_id
  ) THEN
    RETURN jsonb_build_object(
      'already_exists', true,
      'out_tx_id', p_out_tx_id,
      'in_tx_id', p_in_tx_id
    );
  END IF;

  -- Lock both accounts in deterministic UUID order to prevent deadlocks
  PERFORM 1
  FROM public.accounts
  WHERE id IN (p_from_account_id, p_to_account_id)
    AND user_id = v_user_id
    AND deleted_at IS NULL
  ORDER BY id
  FOR UPDATE;
  -- ... category insert, 2 account UPDATEs, transactions INSERT (lines 73-169) ...
```

---

## 3. Exact Files to Create

### A. `supabase/migrations/0014_create_transfer_idempotency_guard.sql`

```sql
-- Migration 0014: Harden create_transfer concurrent idempotency (ADR-0005, Option C)
-- Keeps pre-lock EXISTS (safe after wallet archiving), re-checks EXISTS after FOR UPDATE,
-- and wraps ALL locks/category insert/account updates/transaction inserts inside one
-- BEGIN ... EXCEPTION WHEN unique_violation subtransaction block so a 23505 rolls back
-- every write atomically. Returns already_exists only when p_out_tx_id is owned by auth.uid().

CREATE OR REPLACE FUNCTION public.create_transfer(
  p_from_account_id UUID,
  p_to_account_id UUID,
  p_amount NUMERIC,
  p_transaction_date DATE,
  p_note TEXT DEFAULT NULL,
  p_out_tx_id UUID DEFAULT NULL,
  p_in_tx_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID;
  v_from_name TEXT;
  v_to_name TEXT;
  v_transfer_category_id UUID;
  v_trimmed_note TEXT;
  v_out_note TEXT;
  v_in_note TEXT;
  v_out_id UUID;
  v_in_id UUID;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_from_account_id IS NULL OR p_to_account_id IS NULL OR p_from_account_id = p_to_account_id THEN
    RAISE EXCEPTION 'Source and destination accounts must be different';
  END IF;

  IF p_amount IS NULL OR p_amount = 'NaN'::numeric OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Transfer amount must be greater than 0';
  END IF;

  IF p_transaction_date IS NULL THEN
    RAISE EXCEPTION 'Transaction date is required';
  END IF;

  IF p_out_tx_id IS NOT NULL AND p_in_tx_id IS NOT NULL AND p_out_tx_id = p_in_tx_id THEN
    RAISE EXCEPTION 'Transfer transaction IDs must be distinct';
  END IF;

  -- Pre-lock idempotency check (handles retries even if an account was archived later).
  -- Intentionally omits deleted_at IS NULL so soft-deleted transfers are never recreated.
  IF p_out_tx_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.transactions
    WHERE id = p_out_tx_id
      AND user_id = v_user_id
  ) THEN
    RETURN jsonb_build_object(
      'already_exists', true,
      'out_tx_id', p_out_tx_id,
      'in_tx_id', p_in_tx_id
    );
  END IF;

  -- Single subtransaction block wrapping ALL locks, post-lock check, and ALL writes.
  -- Do NOT move any UPDATE or INSERT outside this BEGIN ... EXCEPTION block.
  BEGIN
    -- Lock both accounts in deterministic UUID order to prevent deadlocks
    PERFORM 1
    FROM public.accounts
    WHERE id IN (p_from_account_id, p_to_account_id)
      AND user_id = v_user_id
      AND deleted_at IS NULL
    ORDER BY id
    FOR UPDATE;

    -- Post-lock idempotency re-check (handles same-account-pair races without 23505)
    IF p_out_tx_id IS NOT NULL AND EXISTS (
      SELECT 1
      FROM public.transactions
      WHERE id = p_out_tx_id
        AND user_id = v_user_id
    ) THEN
      RETURN jsonb_build_object(
        'already_exists', true,
        'out_tx_id', p_out_tx_id,
        'in_tx_id', p_in_tx_id
      );
    END IF;

    SELECT name INTO v_from_name
    FROM public.accounts
    WHERE id = p_from_account_id
      AND user_id = v_user_id
      AND deleted_at IS NULL;

    SELECT name INTO v_to_name
    FROM public.accounts
    WHERE id = p_to_account_id
      AND user_id = v_user_id
      AND deleted_at IS NULL;

    IF v_from_name IS NULL OR v_to_name IS NULL THEN
      RAISE EXCEPTION 'Account not found or access denied';
    END IF;

    -- Resolve or create dedicated 'Transfer' category for the user
    SELECT id INTO v_transfer_category_id
    FROM public.categories
    WHERE LOWER(name) = 'transfer'
      AND (user_id = v_user_id OR is_default = true OR user_id IS NULL)
    ORDER BY (user_id = v_user_id) DESC NULLS LAST
    LIMIT 1;

    IF v_transfer_category_id IS NULL THEN
      INSERT INTO public.categories (user_id, name, icon, color, type, is_default, sort_order)
      VALUES (v_user_id, 'Transfer', 'ArrowRightLeft', '#14B8A6', 'expense', false, 99)
      RETURNING id INTO v_transfer_category_id;
    END IF;

    UPDATE public.accounts
    SET balance = balance - p_amount
    WHERE id = p_from_account_id
      AND user_id = v_user_id
      AND deleted_at IS NULL;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Account not found or access denied';
    END IF;

    UPDATE public.accounts
    SET balance = balance + p_amount
    WHERE id = p_to_account_id
      AND user_id = v_user_id
      AND deleted_at IS NULL;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Account not found or access denied';
    END IF;

    v_trimmed_note := NULLIF(BTRIM(COALESCE(p_note, '')), '');
    v_out_note := CASE
      WHEN v_trimmed_note IS NOT NULL THEN 'Transfer to ' || v_to_name || ': ' || v_trimmed_note
      ELSE 'Transfer to ' || v_to_name
    END;
    v_in_note := CASE
      WHEN v_trimmed_note IS NOT NULL THEN 'Transfer from ' || v_from_name || ': ' || v_trimmed_note
      ELSE 'Transfer from ' || v_from_name
    END;

    v_out_id := COALESCE(p_out_tx_id, pg_catalog.gen_random_uuid());
    v_in_id := COALESCE(p_in_tx_id, pg_catalog.gen_random_uuid());

    INSERT INTO public.transactions (
      id,
      user_id,
      account_id,
      category_id,
      type,
      amount,
      transaction_date,
      note,
      is_settled
    )
    VALUES
      (
        v_out_id,
        v_user_id,
        p_from_account_id,
        v_transfer_category_id,
        'expense',
        p_amount,
        p_transaction_date,
        v_out_note,
        true
      ),
      (
        v_in_id,
        v_user_id,
        p_to_account_id,
        v_transfer_category_id,
        'income',
        p_amount,
        p_transaction_date,
        v_in_note,
        true
      );

    RETURN jsonb_build_object(
      'already_exists', false,
      'out_tx_id', v_out_id,
      'in_tx_id', v_in_id
    );
  EXCEPTION WHEN unique_violation THEN
    IF p_out_tx_id IS NOT NULL AND EXISTS (
      SELECT 1
      FROM public.transactions
      WHERE id = p_out_tx_id
        AND user_id = v_user_id
    ) THEN
      RETURN jsonb_build_object(
        'already_exists', true,
        'out_tx_id', p_out_tx_id,
        'in_tx_id', p_in_tx_id
      );
    END IF;
    RAISE;
  END;
END;
$$;

REVOKE ALL ON FUNCTION public.create_transfer(UUID, UUID, NUMERIC, DATE, TEXT, UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_transfer(UUID, UUID, NUMERIC, DATE, TEXT, UUID, UUID) FROM anon;
REVOKE ALL ON FUNCTION public.create_transfer(UUID, UUID, NUMERIC, DATE, TEXT, UUID, UUID) FROM service_role;
GRANT EXECUTE ON FUNCTION public.create_transfer(UUID, UUID, NUMERIC, DATE, TEXT, UUID, UUID) TO authenticated;
```

### B. `src/lib/__tests__/create-transfer-migration.test.ts`

```ts
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const MIGRATION_PATH = path.resolve(
  process.cwd(),
  'supabase/migrations/0014_create_transfer_idempotency_guard.sql',
);

function readNormalizedSql(): string {
  const rawSql = fs.readFileSync(MIGRATION_PATH, 'utf-8');
  return rawSql.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
}

describe('0014_create_transfer_idempotency_guard migration contract', () => {
  it('preserves the exact 0012 signature, security flags, and grants without p_user_id', () => {
    const sql = readNormalizedSql();
    assert.match(
      sql,
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.create_transfer\s*\(\s*p_from_account_id\s+UUID\s*,\s*p_to_account_id\s+UUID\s*,\s*p_amount\s+NUMERIC\s*,\s*p_transaction_date\s+DATE\s*,\s*p_note\s+TEXT\s+DEFAULT\s+NULL\s*,\s*p_out_tx_id\s+UUID\s+DEFAULT\s+NULL\s*,\s*p_in_tx_id\s+UUID\s+DEFAULT\s+NULL\s*\)/i,
    );
    assert.equal(/\bp_user_id\b/i.test(sql), false);
    assert.match(sql, /SECURITY\s+DEFINER/i);
    assert.match(sql, /SET\s+search_path\s*=\s*''/i);
    assert.match(sql, /auth\.uid\(\)/i);
    assert.match(sql, /'NaN'::numeric/i);
    const sig =
      'public\\.create_transfer\\s*\\(\\s*UUID\\s*,\\s*UUID\\s*,\\s*NUMERIC\\s*,\\s*DATE\\s*,\\s*TEXT\\s*,\\s*UUID\\s*,\\s*UUID\\s*\\)';
    assert.match(sql, new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+${sig}\\s+FROM\\s+PUBLIC\\s*;`, 'i'));
    assert.match(sql, new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+${sig}\\s+FROM\\s+anon\\s*;`, 'i'));
    assert.match(sql, new RegExp(`REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+${sig}\\s+FROM\\s+service_role\\s*;`, 'i'));
    assert.match(sql, new RegExp(`GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+${sig}\\s+TO\\s+authenticated\\s*;`, 'i'));
  });

  it('keeps pre-lock EXISTS before inner BEGIN and wraps all writes inside one unique_violation block', () => {
    const sql = readNormalizedSql();
    const outerBeginIdx = sql.search(/\bAS\s+\$\$\s*[\s\S]*?\bBEGIN\b/i);
    assert.notEqual(outerBeginIdx, -1);
    const afterOuterBeginIdx = sql.indexOf('BEGIN', outerBeginIdx) + 'BEGIN'.length;
    const innerBeginIdx = sql.indexOf('BEGIN', afterOuterBeginIdx);
    const exceptionIdx = sql.search(/EXCEPTION\s+WHEN\s+unique_violation\s+THEN/i);
    const endIdx = sql.indexOf('END;', exceptionIdx);

    assert.equal(innerBeginIdx > afterOuterBeginIdx, true);
    assert.equal(exceptionIdx > innerBeginIdx, true);
    assert.equal(endIdx > exceptionIdx, true);

    const preBlock = sql.slice(afterOuterBeginIdx, innerBeginIdx);
    const tryBlock = sql.slice(innerBeginIdx, exceptionIdx);
    const catchBlock = sql.slice(exceptionIdx, endIdx);

    assert.match(preBlock, /p_out_tx_id\s+IS\s+NOT\s+NULL\s+AND\s+EXISTS/i);
    assert.equal(/deleted_at\s+IS\s+NULL/i.test(preBlock), false);
    assert.equal(/UPDATE\s+public\.accounts/i.test(preBlock), false);
    assert.equal(/INSERT\s+INTO\s+public\./i.test(preBlock), false);

    assert.match(tryBlock, /FOR\s+UPDATE/i);
    assert.match(tryBlock, /p_out_tx_id\s+IS\s+NOT\s+NULL\s+AND\s+EXISTS/i);
    assert.match(tryBlock, /INSERT\s+INTO\s+public\.categories/i);
    assert.equal((tryBlock.match(/UPDATE\s+public\.accounts/gi) ?? []).length, 2);
    assert.match(tryBlock, /INSERT\s+INTO\s+public\.transactions/i);

    assert.match(catchBlock, /p_out_tx_id\s+IS\s+NOT\s+NULL\s+AND\s+EXISTS/i);
    assert.match(catchBlock, /user_id\s*=\s*v_user_id/i);
    assert.match(catchBlock, /'already_exists'\s*,\s*true/i);
    assert.match(catchBlock, /\bRAISE\s*;/i);
  });
});
```

*(Note: verify `afterOuterBeginIdx` -> `innerBeginIdx` in `create-transfer-migration.test.ts` matches cleanly — `outerBeginIdx` finds `AS $$ ... BEGIN`, `sql.indexOf('BEGIN', outerBeginIdx)` gets the outer `BEGIN`, and the next `BEGIN` is the inner subtransaction `BEGIN`!)*

---

## 4. Do Not Touch List

| Path | Reason |
| :--- | :--- |
| `supabase/migrations/0012_transactional_ledger_rpcs.sql` | Immutable applied migration; validated by `transactional-rpcs-migration.test.ts` |
| `src/lib/__tests__/transactional-rpcs-migration.test.ts` | Covers `0012` contract |
| `src/lib/transactions/ledger-rpcs.ts`, `src/app/actions/transactions.ts`, `src/lib/offline-sync/**` | Zero TypeScript caller changes needed |
| `pay_recurring_bill`, `update_transaction` | Out of scope for `P3-1` |
| Remote DB (`npm run db:migrate`) | Do NOT execute without explicit user approval |

---

## 5. Execution Order

1. Create `src/lib/__tests__/create-transfer-migration.test.ts`.
2. Run `npx tsx --test src/lib/__tests__/create-transfer-migration.test.ts` (verify RED).
3. Create `supabase/migrations/0014_create_transfer_idempotency_guard.sql`.
4. Run `npx tsx --test src/lib/__tests__/create-transfer-migration.test.ts src/lib/__tests__/transactional-rpcs-migration.test.ts` (verify GREEN).
5. Update `docs/audit-remaining-issues.md`, `docs/SESSION_STATE.md`, `CHANGELOG.md`, `docs/adr/0005-create-transfer-idempotency-guard.md`, `docs/adr/README.md`, `docs/superpowers/specs/README.md`, and `docs/superpowers/plans/README.md`.
6. Run `npm run drift:check && npm test && npm run lint && npm run build:check`.

---

## 6. Acceptance Criteria Checklist

- [x] `0014_create_transfer_idempotency_guard.sql` created; `0012` untouched.
- [x] `create-transfer-migration.test.ts` RED -> GREEN; `transactional-rpcs-migration.test.ts` stays GREEN.
- [x] `npm run drift:check` exits `0` (`All 8 *-design.md spec(s) have matching plan files`).
- [x] `npm test`, `npm run lint`, and `npm run build:check` exit `0` (report env-gated `rls.test.ts` skips).
- [x] `npm run db:migrate` was **not** run automatically; marked pending user approval + non-prod concurrency test.
