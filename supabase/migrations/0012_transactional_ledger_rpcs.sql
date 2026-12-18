-- Migration 0012: Transactional PostgreSQL RPCs for createTransfer, payRecurringBill, and updateTransaction
-- Replaces multi-step client-orchestrated balance + ledger writes with atomic SECURITY DEFINER RPCs
-- deriving auth.uid() internally and revoking PUBLIC/anon/service_role execute access.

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
END;
$$;

REVOKE ALL ON FUNCTION public.create_transfer(UUID, UUID, NUMERIC, DATE, TEXT, UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_transfer(UUID, UUID, NUMERIC, DATE, TEXT, UUID, UUID) FROM anon;
REVOKE ALL ON FUNCTION public.create_transfer(UUID, UUID, NUMERIC, DATE, TEXT, UUID, UUID) FROM service_role;
GRANT EXECUTE ON FUNCTION public.create_transfer(UUID, UUID, NUMERIC, DATE, TEXT, UUID, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.pay_recurring_bill(
  p_bill_id UUID,
  p_paid_date DATE DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID;
  v_bill RECORD;
  v_paid_date DATE;
  v_next_due_date DATE;
  v_new_balance NUMERIC;
  v_tx_id UUID;
  v_tx_note TEXT;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_bill_id IS NULL THEN
    RAISE EXCEPTION 'Invalid bill ID';
  END IF;

  SELECT id, user_id, account_id, category_id, name, amount, frequency, next_due_date, note
  INTO v_bill
  FROM public.recurring_bills
  WHERE id = p_bill_id
    AND user_id = v_user_id
    AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Recurring bill not found';
  END IF;

  IF v_bill.amount IS NULL OR v_bill.amount = 'NaN'::numeric OR v_bill.amount <= 0 THEN
    RAISE EXCEPTION 'Invalid amount';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.categories
    WHERE id = v_bill.category_id
      AND (user_id IS NULL OR user_id = v_user_id OR is_default = true)
  ) THEN
    RAISE EXCEPTION 'Category not found or access denied';
  END IF;

  UPDATE public.accounts
  SET balance = balance - v_bill.amount
  WHERE id = v_bill.account_id
    AND user_id = v_user_id
    AND deleted_at IS NULL
  RETURNING balance INTO v_new_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found or access denied';
  END IF;

  v_paid_date := COALESCE(p_paid_date, (now() AT TIME ZONE 'Asia/Jakarta')::DATE);
  v_next_due_date := public.advance_recurring_next_due(v_bill.next_due_date, v_bill.frequency);
  v_tx_note := 'Bill Paid: ' || v_bill.name || CASE
    WHEN NULLIF(BTRIM(COALESCE(v_bill.note, '')), '') IS NOT NULL THEN ' - ' || BTRIM(v_bill.note)
    ELSE ''
  END;

  INSERT INTO public.transactions (
    user_id,
    account_id,
    category_id,
    type,
    amount,
    transaction_date,
    note,
    is_settled
  )
  VALUES (
    v_user_id,
    v_bill.account_id,
    v_bill.category_id,
    'expense',
    v_bill.amount,
    v_paid_date,
    v_tx_note,
    true
  )
  RETURNING id INTO v_tx_id;

  UPDATE public.recurring_bills
  SET last_paid_date = v_paid_date,
      next_due_date = v_next_due_date,
      updated_at = now()
  WHERE id = p_bill_id
    AND user_id = v_user_id
    AND deleted_at IS NULL;

  RETURN jsonb_build_object(
    'transaction_id', v_tx_id,
    'new_balance', v_new_balance,
    'last_paid_date', v_paid_date,
    'next_due_date', v_next_due_date
  );
END;
$$;

REVOKE ALL ON FUNCTION public.pay_recurring_bill(UUID, DATE) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.pay_recurring_bill(UUID, DATE) FROM anon;
REVOKE ALL ON FUNCTION public.pay_recurring_bill(UUID, DATE) FROM service_role;
GRANT EXECUTE ON FUNCTION public.pay_recurring_bill(UUID, DATE) TO authenticated;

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

  -- Lock involved account(s) in deterministic UUID order to prevent deadlocks
  PERFORM 1
  FROM public.accounts
  WHERE id IN (v_old_tx.account_id, p_account_id)
    AND user_id = v_user_id
    AND deleted_at IS NULL
  ORDER BY id
  FOR UPDATE;

  IF NOT EXISTS (
    SELECT 1
    FROM public.accounts
    WHERE id = p_account_id
      AND user_id = v_user_id
      AND deleted_at IS NULL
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
        AND user_id = v_user_id
        AND deleted_at IS NULL;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Account not found or access denied';
      END IF;
    END IF;
  ELSE
    IF v_old_settled THEN
      UPDATE public.accounts
      SET balance = balance + v_reverse_delta
      WHERE id = v_old_tx.account_id
        AND user_id = v_user_id
        AND deleted_at IS NULL;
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
