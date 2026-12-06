-- Net worth tables, balance_latest() and net_worth_by_month() check. NOT a migration.
-- Run after 20261201000001_net_worth_loans.sql and 20261207000001_net_worth_review_fixes.sql:
-- by hand in the Supabase SQL editor, with `supabase db query --linked -f supabase/checks/net_worth_check.sql`,
-- or locally with
-- `supabase/checks/sandbox/run.sh supabase/migrations/20261201000001_net_worth_loans.sql supabase/migrations/20261207000001_net_worth_review_fixes.sql -- supabase/checks/net_worth_check.sql`.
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
--   empty     liquid account without a snapshot until 2099-12-05, when it gets a balance of 0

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
  b_oct record; b_nov record; b_mid record; b_dec record; a_oct record; a_nov record; a_mid record; a_dec record;
  r record;
  n bigint;
  ok boolean;
  results text := '';
BEGIN
  -- Baseline, before any test item exists.
  SELECT * INTO b_oct FROM public.net_worth_by_month('2099-10-01', '2099-11-30') WHERE month_start = '2099-10-01';
  SELECT * INTO b_nov FROM public.net_worth_by_month('2099-10-01', '2099-11-30') WHERE month_start = '2099-11-01';
  SELECT * INTO b_mid FROM public.net_worth_by_month('2099-11-01', '2099-11-20');
  SELECT * INTO b_dec FROM public.net_worth_by_month('2099-12-01', '2099-12-31');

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

  -- net_worth_by_month(): differences against the baseline.
  SELECT * INTO a_oct FROM public.net_worth_by_month('2099-10-01', '2099-11-30') WHERE month_start = '2099-10-01';
  SELECT * INTO a_nov FROM public.net_worth_by_month('2099-10-01', '2099-11-30') WHERE month_start = '2099-11-01';
  SELECT * INTO a_mid FROM public.net_worth_by_month('2099-11-01', '2099-11-20');

  results := results || format(' two_months=%s', (SELECT count(*) FROM public.net_worth_by_month('2099-10-01', '2099-11-30')) = 2);
  results := results || format(' oct_cutoff=%s', a_oct.cutoff = '2099-10-31');
  results := results || format(' mid_cutoff=%s', a_mid.cutoff = '2099-11-20');
  -- October: only the car (2099-09-01) and the old account (2099-10-01) have a snapshot.
  results := results || format(' oct_liquid=%s', a_oct.liquid_assets - b_oct.liquid_assets = 700);
  results := results || format(' oct_illiquid=%s', a_oct.illiquid_assets - b_oct.illiquid_assets = 15000);
  results := results || format(' oct_missing=%s', a_oct.missing_items - b_oct.missing_items = 9);
  results := results || format(' oct_stale=%s', a_oct.stale_items - b_oct.stale_items = 1);
  results := results || format(' oct_items_with_balance=%s', a_oct.items_with_balance - b_oct.items_with_balance = 2);
  -- November: old account closed on the 10th, empty account never got a snapshot.
  results := results || format(' nov_liquid=%s', a_nov.liquid_assets - b_nov.liquid_assets = 5200);
  results := results || format(' nov_retirement=%s', a_nov.retirement_assets - b_nov.retirement_assets = 20000);
  results := results || format(' nov_illiquid=%s', a_nov.illiquid_assets - b_nov.illiquid_assets = 165000);
  results := results || format(' nov_total_assets=%s', a_nov.total_assets - b_nov.total_assets = 190200);
  results := results || format(' nov_debt_total=%s', a_nov.debt_total - b_nov.debt_total = 136500);
  results := results || format(' nov_secured=%s', a_nov.secured_debt - b_nov.secured_debt = 132000);
  results := results || format(' nov_unsecured=%s', a_nov.unsecured_debt - b_nov.unsecured_debt = 4500);
  results := results || format(' nov_non_debt=%s', a_nov.non_debt_liabilities - b_nov.non_debt_liabilities = 2000);
  results := results || format(' nov_net_worth_total=%s', a_nov.net_worth_total - b_nov.net_worth_total = 53700);
  results := results || format(' nov_net_worth_liquid=%s', a_nov.net_worth_liquid - b_nov.net_worth_liquid = 700);
  results := results || format(' nov_missing=%s', a_nov.missing_items - b_nov.missing_items = 1);
  results := results || format(' nov_stale=%s', a_nov.stale_items - b_nov.stale_items = 1);
  results := results || format(' nov_items_with_balance=%s', a_nov.items_with_balance - b_nov.items_with_balance = 9);
  results := results || format(' nov_has_estimates=%s', a_nov.has_estimates);
  results := results || format(' mid_liquid=%s', a_mid.liquid_assets - b_mid.liquid_assets = 5000);

  -- balance_latest().
  SELECT * INTO r FROM public.balance_latest('2099-11-30') WHERE item_id = card_id;
  results := results || format(' latest_card=%s', r.balance = 1500 AND r.source = 'online_banking' AND r.as_of = '2099-11-20');
  results := results || format(' latest_card_fresh=%s', r.days_since_update = 10 AND NOT r.is_stale);
  SELECT * INTO r FROM public.balance_latest('2099-11-30') WHERE item_id = pension_id;
  results := results || format(' statement_beats_online=%s', r.balance = 20000 AND r.source = 'statement');
  SELECT * INTO r FROM public.balance_latest('2099-11-30') WHERE item_id = car_id;
  results := results || format(' car_stale_estimate=%s', r.is_stale AND r.is_estimate AND r.days_since_update = 90);
  SELECT * INTO r FROM public.balance_latest('2099-11-30') WHERE item_id = empty_id;
  results := results || format(' empty_listed_without_balance=%s', r.item_id = empty_id AND r.balance IS NULL);
  results := results || format(' closed_hidden=%s', NOT EXISTS (SELECT 1 FROM public.balance_latest('2099-11-30') WHERE item_id = old_id));
  results := results || format(' no_snapshot_yet=%s', (SELECT balance FROM public.balance_latest('2099-11-04') WHERE item_id = card_id) IS NULL);

  -- A balance of 0 is a loaded item, not a missing one: a paid-off portfolio stays visible.
  INSERT INTO public.balance_snapshots (item_id, as_of, balance, source) VALUES (empty_id, '2099-12-05', 0, 'online_banking');
  SELECT * INTO a_dec FROM public.net_worth_by_month('2099-12-01', '2099-12-31');
  results := results || format(' zero_balance_counts=%s', a_dec.items_with_balance - b_dec.items_with_balance = 10
    AND a_dec.missing_items - b_dec.missing_items = 0);

  -- RLS, authenticated phase. The subtransaction is undone at the end, which also restores the role.
  BEGIN
    PERFORM set_config('role', 'authenticated', true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', owner_uid, 'role', 'authenticated')::text, true);
    results := results || format(' owner_sees_test_items=%s', (SELECT count(*) FROM public.balance_items WHERE name LIKE 'zz %') = 11);
    results := results || format(' owner_latest=%s', (SELECT count(*) FROM public.balance_latest('2099-11-30') WHERE item_id = cash_id) = 1);

    PERFORM set_config('request.jwt.claims', json_build_object('sub', other_uid, 'role', 'authenticated')::text, true);
    results := results || format(' other_sees_no_items=%s', (SELECT count(*) FROM public.balance_items) = 0);
    results := results || format(' other_sees_no_snapshots=%s', (SELECT count(*) FROM public.balance_snapshots) = 0);
    results := results || format(' other_sees_no_terms=%s', (SELECT count(*) FROM public.loan_terms) = 0);
    results := results || format(' other_latest_empty=%s', (SELECT count(*) FROM public.balance_latest('2099-11-30')) = 0);
    results := results || format(' other_net_worth_zero=%s', (SELECT total_assets = 0 AND debt_total = 0 AND missing_items = 0
      AND items_with_balance = 0
      FROM public.net_worth_by_month('2099-11-01', '2099-11-30')));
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
