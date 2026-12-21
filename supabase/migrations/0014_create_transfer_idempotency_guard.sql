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
