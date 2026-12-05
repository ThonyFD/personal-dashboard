-- Transaction category and seasonal budget check. NOT a migration: run by hand
-- in the Supabase SQL editor after 20261205000001_transaction_category.sql.
--
-- December Navidad spend is 45.00: 30.00 with a merchant and 15.00 without one.
-- The final exception rolls back the synthetic 2099 rows and prints
-- "TRANSACTION CATEGORY CHECK RESULTS: name=t ...". Every check must say t.

DO $transaction_category_check$
DECLARE
  shop_cat_id bigint;
  navidad_cat_id bigint;
  shop_id bigint;
  own_id bigint;
  mail_id bigint;
  untagged_txn_id public.transactions.id%TYPE;
  tagged_txn_id public.transactions.id%TYPE;
  own_txn_id public.transactions.id%TYPE;
  no_merchant_txn_id public.transactions.id%TYPE;
  follows_move boolean;
  rejected_constraint text;
  results text := '';
BEGIN
  INSERT INTO public.categories (name, icon, color, is_default)
  VALUES ('zz shop cat', '🧪', '#000000', false)
  RETURNING id INTO shop_cat_id;

  INSERT INTO public.categories (name, icon, color, is_default)
  VALUES ('zz navidad cat', '🧪', '#000000', false)
  RETURNING id INTO navidad_cat_id;

  INSERT INTO public.merchants (name, normalized_name, category_id)
  VALUES ('ZZ SHOP', 'zz shop', shop_cat_id)
  RETURNING id INTO shop_id;

  INSERT INTO public.merchants (name, normalized_name, category_id, is_own_account)
  VALUES ('ZZ OWN', 'zz own', NULL, true)
  RETURNING id INTO own_id;

  INSERT INTO public.emails (gmail_message_id, sender_email, received_at, body_hash, parsed)
  VALUES ('zz-transaction-category-check', 'zz-check@example.invalid', '2099-12-05T12:00:00Z', 'zz', true)
  RETURNING id INTO mail_id;

  INSERT INTO public.transactions
    (email_id, merchant_id, txn_type, channel, amount, txn_date, provider, idempotency_key, category_id)
  VALUES (mail_id, shop_id, 'PURCHASE', 'CARD', 40.00, '2099-12-05', 'zz-check', 'zz-txn-category-1', NULL)
  RETURNING id INTO untagged_txn_id;

  INSERT INTO public.transactions
    (email_id, merchant_id, txn_type, channel, amount, txn_date, provider, idempotency_key, category_id)
  VALUES (mail_id, shop_id, 'PURCHASE', 'CARD', 30.00, '2099-12-06', 'zz-check', 'zz-txn-category-2', navidad_cat_id)
  RETURNING id INTO tagged_txn_id;

  INSERT INTO public.transactions
    (email_id, merchant_id, txn_type, channel, amount, txn_date, provider, idempotency_key, category_id)
  VALUES (mail_id, own_id, 'TRANSFER', 'MOBILE_PAYMENT', 500.00, '2099-12-07', 'zz-check', 'zz-txn-category-3', navidad_cat_id)
  RETURNING id INTO own_txn_id;

  INSERT INTO public.transactions
    (email_id, merchant_id, txn_type, channel, amount, txn_date, provider, idempotency_key, category_id)
  VALUES (mail_id, NULL, 'PURCHASE', 'CARD', 15.00, '2099-12-08', 'zz-check', 'zz-txn-category-4', navidad_cat_id)
  RETURNING id INTO no_merchant_txn_id;

  INSERT INTO public.budgets (category_id, label, monthly_limit, active_months)
  VALUES
    (shop_cat_id, 'zz shop cat', 100.00, NULL),
    (navidad_cat_id, 'zz navidad cat', 200.00, '{12}');

  results := results || format(
    ' shop_spent_is_40=%s',
    EXISTS (SELECT 1 FROM public.budget_status('2099-12-20') WHERE category_id = shop_cat_id AND spent = 40.00)
  );
  results := results || format(
    ' navidad_spent_is_45=%s',
    EXISTS (SELECT 1 FROM public.budget_status('2099-12-20') WHERE category_id = navidad_cat_id AND spent = 45.00)
  );
  results := results || format(
    ' navidad_hidden_in_november=%s',
    NOT EXISTS (SELECT 1 FROM public.budget_status('2099-11-20') WHERE category_id = navidad_cat_id)
  );
  results := results || format(
    ' shop_shown_in_november=%s',
    EXISTS (SELECT 1 FROM public.budget_status('2099-11-20') WHERE category_id = shop_cat_id)
  );

  results := results || format(
    ' view_effective_category=%s',
    EXISTS (
      SELECT 1 FROM public.v_transactions
      WHERE id = tagged_txn_id AND category_id = navidad_cat_id
        AND transaction_category_id = navidad_cat_id AND merchant_category_id = shop_cat_id
    )
  );
  results := results || format(
    ' view_own_account_no_category=%s',
    EXISTS (SELECT 1 FROM public.v_transactions WHERE id = own_txn_id AND category_id IS NULL)
  );
  results := results || format(
    ' view_no_merchant_effective_category=%s',
    EXISTS (
      SELECT 1 FROM public.v_transactions
      WHERE id = no_merchant_txn_id AND merchant_id IS NULL AND category_id = navidad_cat_id
    )
  );

  UPDATE public.merchants SET category_id = navidad_cat_id WHERE id = shop_id;
  SELECT EXISTS (
    SELECT 1 FROM public.v_transactions
    WHERE id = untagged_txn_id AND category_id = navidad_cat_id AND transaction_category_id IS NULL
  ) AND EXISTS (
    SELECT 1 FROM public.v_transactions
    WHERE id = tagged_txn_id AND category_id = navidad_cat_id AND transaction_category_id = navidad_cat_id
  ) INTO follows_move;

  UPDATE public.merchants SET category_id = shop_cat_id WHERE id = shop_id;
  results := results || format(
    ' merchant_change_keeps_tag=%s',
    follows_move AND EXISTS (
      SELECT 1 FROM public.v_transactions
      WHERE id = untagged_txn_id AND category_id = shop_cat_id AND transaction_category_id IS NULL
    ) AND EXISTS (
      SELECT 1 FROM public.v_transactions
      WHERE id = tagged_txn_id AND category_id = navidad_cat_id AND transaction_category_id = navidad_cat_id
    )
  );

  BEGIN
    UPDATE public.budgets SET active_months = '{}' WHERE category_id = navidad_cat_id;
    results := results || ' empty_months_rejected=f';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS rejected_constraint = CONSTRAINT_NAME;
    results := results || format(' empty_months_rejected=%s', rejected_constraint = 'budgets_active_months_valid');
  END;

  BEGIN
    UPDATE public.budgets SET active_months = '{13}' WHERE category_id = navidad_cat_id;
    results := results || ' month_13_rejected=f';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS rejected_constraint = CONSTRAINT_NAME;
    results := results || format(' month_13_rejected=%s', rejected_constraint = 'budgets_active_months_valid');
  END;

  BEGIN
    UPDATE public.budgets SET active_months = '{{11,12}}' WHERE category_id = navidad_cat_id;
    results := results || ' nested_months_rejected=f';
  EXCEPTION WHEN check_violation THEN
    GET STACKED DIAGNOSTICS rejected_constraint = CONSTRAINT_NAME;
    results := results || format(' nested_months_rejected=%s', rejected_constraint = 'budgets_active_months_valid');
  END;

  DELETE FROM public.categories WHERE id = navidad_cat_id;
  results := results || format(
    ' delete_category_clears_tag=%s',
    EXISTS (SELECT 1 FROM public.transactions WHERE id = tagged_txn_id AND category_id IS NULL)
  );

  RAISE EXCEPTION 'TRANSACTION CATEGORY CHECK RESULTS:%', results;
END;
$transaction_category_check$;
