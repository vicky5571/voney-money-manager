-- Migration 0011: Harden increment_account_balance RPC
-- Drops the insecure 3-argument overload that accepted a caller-supplied p_user_id
-- and replaces it with a 2-argument SECURITY DEFINER function deriving auth.uid().

DROP FUNCTION IF EXISTS public.increment_account_balance(UUID, NUMERIC, UUID);

CREATE OR REPLACE FUNCTION public.increment_account_balance(
  p_account_id UUID,
  p_amount NUMERIC
)
RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID;
  v_new_balance NUMERIC;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  IF p_amount IS NULL OR p_amount = 'NaN'::numeric THEN
    RAISE EXCEPTION 'Invalid amount';
  END IF;

  UPDATE public.accounts
  SET balance = balance + p_amount
  WHERE id = p_account_id
    AND user_id = v_user_id
    AND deleted_at IS NULL
  RETURNING balance INTO v_new_balance;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found or access denied';
  END IF;

  RETURN v_new_balance;
END;
$$;

REVOKE ALL ON FUNCTION public.increment_account_balance(UUID, NUMERIC) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.increment_account_balance(UUID, NUMERIC) FROM anon;
REVOKE ALL ON FUNCTION public.increment_account_balance(UUID, NUMERIC) FROM service_role;
GRANT EXECUTE ON FUNCTION public.increment_account_balance(UUID, NUMERIC) TO authenticated;
