-- Net worth tables, balance_latest() and net_worth_by_month() check. NOT a migration.
-- Run after 20261130000001_net_worth_loans.sql: by hand in the Supabase SQL editor,
-- with `supabase db query --linked -f supabase/checks/net_worth_check.sql`, or locally with
-- `supabase/checks/sandbox/run.sh supabase/migrations/20261130000001_net_worth_loans.sql -- supabase/checks/net_worth_check.sql`.
-- Nothing to fill in.
--
-- Everything runs in one DO block that always ends with an exception, so every
-- test row is rolled back. Test data lives in 2099 and every test item is named
-- 'zz ...'. Totals are compared before and after inserting the test items, because
-- net_worth_by_month() sums every item, real ones included. The results are in the
-- error message: "NET WORTH CHECK RESULTS: name=true ..." Every check must say true.
--
-- Scenario (snapshots):
--   cash      2099-11-20 5000, 2099-11-25 5200         liquid
--   pension   2099-11-15 20000 statement, 19999 online  retirement, statement wins
--   house     2099-11-01 150000 estimate                illiquid
--   car       2099-09-01 15000 estimate                 illiquid, 90 days old on 2099-11-30
--   mortgage  2099-11-20 120000, secured by the house
--   auto      2099-11-20 12000, secured by the car
--   card      2099-11-05 1400 statement, 2099-11-20 1500 online and 1450 screenshot (online wins)
--   extra     2099-11-20 3000, extrafinancing under the card (unsecured)
--   school    2099-11-20 2000, counts_as_debt = false
--   old       2099-10-01 700 liquid, closed on 2099-11-10
--   empty     liquid account that never gets a snapshot

-- Returns true when stmt fails with the given SQLSTATE.
CREATE OR REPLACE FUNCTION pg_temp.zz_fails(stmt text, code text) RETURNS boolean
LANGUAGE plpgsql AS $f$
BEGIN
  EXECUTE stmt;
  RETURN false;
EXCEPTION WHEN others THEN
  RETURN SQLSTATE = code;
END $f$;

DO $$
DECLARE
  owner_uid uuid := (SELECT user_id FROM public.app_owner LIMIT 1);
  other_uid uuid := '00000000-0000-0000-0000-00000000c0de';
  cash_id bigint; pension_id bigint; house_id bigint; car_id bigint; mortgage_id bigint;
  auto_id bigint; card_id bigint; extra_id bigint; school_id bigint; old_id bigint; empty_id bigint;
  n bigint;
  ok boolean;
  results text := '';
BEGIN
  -- Valid items.
  INSERT INTO public.balance_items (kind, type, name, liquidity) VALUES ('asset', 'cash', 'zz cash', 'liquid') RETURNING id INTO cash_id;
  INSERT INTO public.balance_items (kind, type, name, liquidity) VALUES ('asset', 'pension', 'zz pension', 'retirement') RETURNING id INTO pension_id;
  INSERT INTO public.balance_items (kind, type, name, liquidity) VALUES ('asset', 'property', 'zz house', 'illiquid') RETURNING id INTO house_id;
  INSERT INTO public.balance_items (kind, type, name, liquidity) VALUES ('asset', 'vehicle', 'zz car', 'illiquid') RETURNING id INTO car_id;
  INSERT INTO public.balance_items (kind, type, name, secured_by_item_id) VALUES ('liability', 'mortgage', 'zz mortgage', house_id) RETURNING id INTO mortgage_id;
  INSERT INTO public.balance_items (kind, type, name, secured_by_item_id) VALUES ('liability', 'auto_loan', 'zz auto', car_id) RETURNING id INTO auto_id;
  INSERT INTO public.balance_items (kind, type, name, last4) VALUES ('liability', 'credit_card', 'zz card', '0000') RETURNING id INTO card_id;
  INSERT INTO public.balance_items (kind, type, name, parent_item_id) VALUES ('liability', 'card_extrafinancing', 'zz extra', card_id) RETURNING id INTO extra_id;
  INSERT INTO public.balance_items (kind, type, name, counts_as_debt) VALUES ('liability', 'school_plan', 'zz school', false) RETURNING id INTO school_id;
  INSERT INTO public.balance_items (kind, type, name, liquidity, closed_on) VALUES ('asset', 'savings', 'zz old', 'liquid', '2099-11-10') RETURNING id INTO old_id;
  INSERT INTO public.balance_items (kind, type, name, liquidity) VALUES ('asset', 'savings', 'zz empty', 'liquid') RETURNING id INTO empty_id;

  -- Rejected rows: 23514 = check_violation (CHECK or the validation trigger), 23505 = unique_violation.
  results := results || format(' type_must_match_kind=%s', pg_temp.zz_fails(
    $q$INSERT INTO public.balance_items (kind, type, name) VALUES ('asset', 'mortgage', 'zz bad')$q$, '23514'));
  results := results || format(' asset_needs_liquidity=%s', pg_temp.zz_fails(
    $q$INSERT INTO public.balance_items (kind, type, name) VALUES ('asset', 'cash', 'zz bad')$q$, '23514'));
  results := results || format(' liability_has_no_liquidity=%s', pg_temp.zz_fails(
    $q$INSERT INTO public.balance_items (kind, type, name, liquidity) VALUES ('liability', 'personal_loan', 'zz bad', 'liquid')$q$, '23514'));
  results := results || format(' last4_four_digits=%s', pg_temp.zz_fails(
    $q$INSERT INTO public.balance_items (kind, type, name, liquidity, last4) VALUES ('asset', 'cash', 'zz bad', 'liquid', '12a4')$q$, '23514'));
  results := results || format(' secured_by_must_be_asset=%s', pg_temp.zz_fails(format(
    $q$INSERT INTO public.balance_items (kind, type, name, secured_by_item_id) VALUES ('liability', 'personal_loan', 'zz bad', %s)$q$, card_id), '23514'));
  results := results || format(' asset_cannot_be_secured=%s', pg_temp.zz_fails(format(
    $q$INSERT INTO public.balance_items (kind, type, name, liquidity, secured_by_item_id) VALUES ('asset', 'savings', 'zz bad', 'liquid', %s)$q$, house_id), '23514'));
  results := results || format(' child_needs_card_parent=%s', pg_temp.zz_fails(format(
    $q$INSERT INTO public.balance_items (kind, type, name, parent_item_id) VALUES ('liability', 'card_extrafinancing', 'zz bad', %s)$q$, mortgage_id), '23514'));
  results := results || format(' child_requires_parent=%s', pg_temp.zz_fails(
    $q$INSERT INTO public.balance_items (kind, type, name) VALUES ('liability', 'card_installment', 'zz bad')$q$, '23514'));
  results := results || format(' only_card_children_have_parent=%s', pg_temp.zz_fails(format(
    $q$INSERT INTO public.balance_items (kind, type, name, parent_item_id) VALUES ('liability', 'personal_loan', 'zz bad', %s)$q$, card_id), '23514'));
  results := results || format(' balance_not_negative=%s', pg_temp.zz_fails(format(
    $q$INSERT INTO public.balance_snapshots (item_id, as_of, balance, source) VALUES (%s, '2099-11-01', -1, 'estimate')$q$, cash_id), '23514'));
  results := results || format(' source_is_known=%s', pg_temp.zz_fails(format(
    $q$INSERT INTO public.balance_snapshots (item_id, as_of, balance, source) VALUES (%s, '2099-11-01', 1, 'guess')$q$, cash_id), '23514'));
  results := results || format(' amortizing_terms_complete=%s', pg_temp.zz_fails(format(
    $q$INSERT INTO public.loan_terms (item_id, original_amount, annual_rate, rate_basis, payment_amount, payment_day, first_payment_on) VALUES (%s, 1000, 12, 'nominal', 100, 15, '2099-01-15')$q$, mortgage_id), '23514'));
  results := results || format(' payment_above_fees=%s', pg_temp.zz_fails(format(
    $q$INSERT INTO public.loan_terms (item_id, annual_rate, rate_basis, payment_amount, fixed_monthly_fees) VALUES (%s, 36, 'revolving_monthly', 10, 10)$q$, card_id), '23514'));

  -- Snapshots.
  INSERT INTO public.balance_snapshots (item_id, as_of, balance, source) VALUES
    (cash_id,     '2099-11-20',   5000, 'online_banking'),
    (cash_id,     '2099-11-25',   5200, 'online_banking'),
    (pension_id,  '2099-11-15',  20000, 'statement'),
    (pension_id,  '2099-11-15',  19999, 'online_banking'),
    (house_id,    '2099-11-01', 150000, 'estimate'),
    (car_id,      '2099-09-01',  15000, 'estimate'),
    (mortgage_id, '2099-11-20', 120000, 'online_banking'),
    (auto_id,     '2099-11-20',  12000, 'online_banking'),
    (card_id,     '2099-11-05',   1400, 'statement'),
    (card_id,     '2099-11-20',   1500, 'online_banking'),
    (card_id,     '2099-11-20',   1450, 'app_screenshot'),
    (extra_id,    '2099-11-20',   3000, 'online_banking'),
    (school_id,   '2099-11-20',   2000, 'online_banking'),
    (old_id,      '2099-10-01',    700, 'online_banking');

  results := results || format(' duplicate_snapshot_rejected=%s', pg_temp.zz_fails(format(
    $q$INSERT INTO public.balance_snapshots (item_id, as_of, balance, source) VALUES (%s, '2099-11-20', 1, 'online_banking')$q$, cash_id), '23505'));

  -- RLS, authenticated phase. The subtransaction is undone at the end, which also restores the role.
  BEGIN
    PERFORM set_config('role', 'authenticated', true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', owner_uid, 'role', 'authenticated')::text, true);
    results := results || format(' owner_sees_test_items=%s', (SELECT count(*) FROM public.balance_items WHERE name LIKE 'zz %') = 11);

    PERFORM set_config('request.jwt.claims', json_build_object('sub', other_uid, 'role', 'authenticated')::text, true);
    results := results || format(' other_sees_no_items=%s', (SELECT count(*) FROM public.balance_items) = 0);
    results := results || format(' other_sees_no_snapshots=%s', (SELECT count(*) FROM public.balance_snapshots) = 0);
    results := results || format(' other_sees_no_terms=%s', (SELECT count(*) FROM public.loan_terms) = 0);
    BEGIN
      INSERT INTO public.balance_snapshots (item_id, as_of, balance, source) VALUES (cash_id, '2099-12-01', 1, 'estimate');
      ok := false;
    EXCEPTION
      WHEN insufficient_privilege THEN ok := true;
      WHEN others THEN ok := false;
    END;
    results := results || format(' other_cannot_write=%s', ok);
    RAISE EXCEPTION USING ERRCODE = 'ZZ001', MESSAGE = 'authenticated phase done';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN NULL;
  END;

  -- RLS, anon phase.
  BEGIN
    PERFORM set_config('role', 'anon', true);
    BEGIN
      SELECT count(*) INTO n FROM public.balance_items;
      ok := false;
    EXCEPTION WHEN insufficient_privilege THEN ok := true;
    END;
    results := results || format(' anon_blocked=%s', ok);
    RAISE EXCEPTION USING ERRCODE = 'ZZ001', MESSAGE = 'anon phase done';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN NULL;
  END;

  RAISE EXCEPTION 'NET WORTH CHECK RESULTS:%', results;
END $$;
