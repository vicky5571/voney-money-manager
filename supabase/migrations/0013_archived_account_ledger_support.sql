-- Migration 0013: Allow update_transaction to keep or reverse balance on the
-- transaction's own archived account (owned by auth.uid()), while still
-- blocking reassignment into a different archived account.

CREATE OR REPLACE FUNCTION public.update_transaction(
  p_transaction_id UUID,
  p_type TEXT,
  p_amount NUMERIC,
  p_category_id UUID,
  p_account_id UUID,
  p_transaction_date DATE,
  p_note TEXT DEFAULT NULL,
  p_is_settled BOOLEAN DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID;
  v_old_tx RECORD;
  v_old_settled BOOLEAN;
  v_new_settled BOOLEAN;
  v_reverse_delta NUMERIC;
  v_new_delta NUMERIC;
  v_net_delta NUMERIC;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_transaction_id IS NULL THEN
    RAISE EXCEPTION 'Invalid transaction ID';
  END IF;

  IF p_type NOT IN ('income', 'expense') THEN
    RAISE EXCEPTION 'Invalid transaction type';
  END IF;

  IF p_amount IS NULL OR p_amount = 'NaN'::numeric OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Amount must be greater than 0';
  END IF;

  IF p_transaction_date IS NULL THEN
    RAISE EXCEPTION 'Transaction date is required';
  END IF;

  SELECT type, amount, account_id, is_settled
  INTO v_old_tx
  FROM public.transactions
  WHERE id = p_transaction_id
    AND user_id = v_user_id
    AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction not found';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.categories
    WHERE id = p_category_id
      AND (user_id IS NULL OR user_id = v_user_id OR is_default = true)
  ) THEN
    RAISE EXCEPTION 'Category not found or access denied';
  END IF;

  -- Lock involved account(s) in deterministic UUID order to prevent deadlocks.
  -- Allow the transaction's already-linked account even if archived.
  PERFORM 1
  FROM public.accounts
  WHERE id IN (v_old_tx.account_id, p_account_id)
    AND user_id = v_user_id
    AND (deleted_at IS NULL OR id = v_old_tx.account_id)
  ORDER BY id
  FOR UPDATE;

  -- Block assigning a transaction to a DIFFERENT archived account.
  IF NOT EXISTS (
    SELECT 1
    FROM public.accounts
    WHERE id = p_account_id
      AND user_id = v_user_id
      AND (deleted_at IS NULL OR p_account_id = v_old_tx.account_id)
  ) THEN
    RAISE EXCEPTION 'Account not found or access denied';
  END IF;

  v_old_settled := COALESCE(v_old_tx.is_settled, true);
  v_new_settled := COALESCE(p_is_settled, v_old_settled);

  v_reverse_delta := CASE
    WHEN v_old_tx.type = 'income' THEN -v_old_tx.amount
    ELSE v_old_tx.amount
  END;
  v_new_delta := CASE
    WHEN p_type = 'income' THEN p_amount
    ELSE -p_amount
  END;

  IF v_old_tx.account_id = p_account_id THEN
    v_net_delta := (CASE WHEN v_old_settled THEN v_reverse_delta ELSE 0 END)
                 + (CASE WHEN v_new_settled THEN v_new_delta ELSE 0 END);
    IF v_net_delta <> 0 OR v_old_settled OR v_new_settled THEN
      UPDATE public.accounts
      SET balance = balance + v_net_delta
      WHERE id = p_account_id
        AND user_id = v_user_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Account not found or access denied';
      END IF;
    END IF;
  ELSE
    IF v_old_settled THEN
      UPDATE public.accounts
      SET balance = balance + v_reverse_delta
      WHERE id = v_old_tx.account_id
        AND user_id = v_user_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Account not found or access denied';
      END IF;
    END IF;

    IF v_new_settled THEN
      UPDATE public.accounts
      SET balance = balance + v_new_delta
      WHERE id = p_account_id
        AND user_id = v_user_id
        AND deleted_at IS NULL;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Account not found or access denied';
      END IF;
    END IF;
  END IF;

  UPDATE public.transactions
  SET type = p_type,
      amount = p_amount,
      category_id = p_category_id,
      account_id = p_account_id,
      transaction_date = p_transaction_date,
      note = NULLIF(BTRIM(COALESCE(p_note, '')), ''),
      is_settled = v_new_settled,
      updated_at = now()
  WHERE id = p_transaction_id
    AND user_id = v_user_id
    AND deleted_at IS NULL;

  RETURN jsonb_build_object(
    'transaction_id', p_transaction_id,
    'is_settled', v_new_settled
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_transaction(UUID, TEXT, NUMERIC, UUID, UUID, DATE, TEXT, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.update_transaction(UUID, TEXT, NUMERIC, UUID, UUID, DATE, TEXT, BOOLEAN) FROM anon;
REVOKE ALL ON FUNCTION public.update_transaction(UUID, TEXT, NUMERIC, UUID, UUID, DATE, TEXT, BOOLEAN) FROM service_role;
GRANT EXECUTE ON FUNCTION public.update_transaction(UUID, TEXT, NUMERIC, UUID, UUID, DATE, TEXT, BOOLEAN) TO authenticated;
