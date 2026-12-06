-- loan_status() and loan_schedule() check. NOT a migration.
-- Run after 20261201000001_net_worth_loans.sql and 20261207000001_net_worth_review_fixes.sql:
-- by hand in the Supabase SQL editor, with `supabase db query --linked -f supabase/checks/loan_status_check.sql`,
-- or locally with
-- `supabase/checks/sandbox/run.sh supabase/migrations/20261201000001_net_worth_loans.sql supabase/migrations/20261207000001_net_worth_review_fixes.sql -- supabase/checks/loan_status_check.sql`.
-- Nothing to fill in.
--
-- Everything runs in one DO block that always ends with an exception, so every
-- test row is rolled back. Test data lives in 2099 and every test item is named
-- 'zz ...'; assertions filter by the test ids, so real loans never mix in.
-- The results are in the error message: "LOAN STATUS CHECK RESULTS: name=t ..."
-- Every check must say t (true). Expected values were computed by hand.
--
-- Scenarios, read on 2099-12-20 unless noted (r = monthly rate):
--   nom      10,000 at 12 %, 36 months, 332.14; 12 paid, balance on the curve (7,055.88)
--   derived  same loan, installments_paid empty: 11 due dates up to 2099-12-10
--   mort     200,000 at 6 %, 360 months, 1,224.10 with 25 of fees; 120 above the curve
--   small    1,000 at 12 %, 12 months; 15 above the curve, 2.91 % (pct rule)
--   ahead    like nom, 500 below the curve
--   never    payment 90 does not cover 100 of interest
--   card     credit card at 36 %, statements 1,000 then 1,100, today 1,150, planned payment 200
--   zero     0 % card installment plan, 1,200 in 12, 4 paid
--   flat     card extrafinancing, 6,000 at 10 % flat, 24 months, 305 with 5 of fees, 6 paid
--   balloon  20,000 at 9 %, 60 months, 5,000 balloon, 348.88; 12 paid
--   noterms  liability without loan_terms
--   nosnap   loan without any snapshot
--   school   0 % school plan, counts_as_debt = false
--   paid     fully paid loan, balance 0, term over
--   feb      payment day 31: due dates 01-31, 02-28, 03-31
--   early    snapshot before the first payment
--   closed   closed on 2099-11-30, hidden afterwards
--   prepaid  like nom, paid off early: balance 0 after 12 of 36
--   flatpaid flat extrafinancing paid off early: balance 0 after 6 of 24
--   lowballoon like balloon, prepaid down to 4,000, below the 5,000 balloon: nothing but the balance left
--   zeroballoon 1,200 at 0 %, 12 x 50 plus a 600 balloon, prepaid down to 400
--   paidahead 1,200 at 0 %, 24 x 50 from 2099-01-15; on 2099-12-10 the 12th installment
--            (due 2099-12-15) is already paid: next payment is the 13th, read on 2099-12-12 too
--   paydaysnap same loan, snapshot on the payment day 2099-12-15 before paying: 11 paid, 650 left,
--            the 12th (due that day) still counts, read on 2099-12-15 too

CREATE OR REPLACE FUNCTION pg_temp.zz_loan(
  p_type text, p_name text, p_basis text, p_amount numeric, p_rate numeric, p_term int,
  p_payment numeric, p_day int, p_first date,
  p_fees numeric DEFAULT 0, p_balloon numeric DEFAULT 0, p_parent bigint DEFAULT NULL,
  p_counts boolean DEFAULT true, p_closed date DEFAULT NULL
) RETURNS bigint LANGUAGE plpgsql AS $f$
DECLARE v_id bigint;
BEGIN
  INSERT INTO public.balance_items (kind, type, name, parent_item_id, counts_as_debt, closed_on)
  VALUES ('liability', p_type, p_name, p_parent, p_counts, p_closed) RETURNING id INTO v_id;
  IF p_basis IS NOT NULL THEN
    INSERT INTO public.loan_terms (item_id, original_amount, annual_rate, rate_basis, term_months,
      payment_amount, payment_day, first_payment_on, fixed_monthly_fees, balloon_amount)
    VALUES (v_id, p_amount, p_rate, p_basis, p_term, p_payment, p_day, p_first, p_fees, p_balloon);
  END IF;
  RETURN v_id;
END $f$;

CREATE OR REPLACE FUNCTION pg_temp.zz_snap(p_item bigint, p_as_of date, p_balance numeric,
  p_paid int DEFAULT NULL, p_source text DEFAULT 'online_banking') RETURNS void LANGUAGE sql AS $f$
  INSERT INTO public.balance_snapshots (item_id, as_of, balance, installments_paid, source)
  VALUES (p_item, p_as_of, p_balance, p_paid, p_source);
$f$;

DO $$
DECLARE
  other_uid uuid := '00000000-0000-0000-0000-00000000c0de';
  nom bigint; derived bigint; mort bigint; small bigint; ahead bigint; never bigint; card bigint;
  zero bigint; flat bigint; balloon bigint; noterms bigint; nosnap bigint; school bigint;
  paid bigint; feb bigint; early bigint; closed bigint; prepaid bigint; flatpaid bigint;
  lowballoon bigint; zeroballoon bigint; paidahead bigint; paydaysnap bigint;
  r record;
  results text := '';
BEGIN
  nom     := pg_temp.zz_loan('personal_loan', 'zz nom', 'nominal', 10000, 12, 36, 332.14, 15, '2099-01-15');
  derived := pg_temp.zz_loan('personal_loan', 'zz derived', 'nominal', 10000, 12, 36, 332.14, 15, '2099-01-15');
  mort    := pg_temp.zz_loan('mortgage', 'zz mort', 'nominal', 200000, 6, 360, 1224.10, 5, '2098-01-05', 25);
  small   := pg_temp.zz_loan('personal_loan', 'zz small', 'nominal', 1000, 12, 12, 88.85, 15, '2099-06-15');
  ahead   := pg_temp.zz_loan('personal_loan', 'zz ahead', 'nominal', 10000, 12, 36, 332.14, 15, '2099-01-15');
  never   := pg_temp.zz_loan('personal_loan', 'zz never', 'nominal', 10000, 12, 36, 90, 15, '2100-01-15');
  card    := pg_temp.zz_loan('credit_card', 'zz card', 'revolving_monthly', NULL, 36, NULL, 200, 20, NULL);
  zero    := pg_temp.zz_loan('card_installment', 'zz zero', 'nominal', 1200, 0, 12, 100, 15, '2099-08-15', p_parent => card);
  flat    := pg_temp.zz_loan('card_extrafinancing', 'zz flat', 'flat', 6000, 10, 24, 305, 15, '2099-07-15', 5, p_parent => card);
  balloon := pg_temp.zz_loan('auto_loan', 'zz balloon', 'nominal', 20000, 9, 60, 348.88, 15, '2099-01-15', 0, 5000);
  noterms := pg_temp.zz_loan('personal_loan', 'zz noterms', NULL, NULL, NULL, NULL, NULL, NULL, NULL);
  nosnap  := pg_temp.zz_loan('personal_loan', 'zz nosnap', 'nominal', 10000, 12, 36, 332.14, 15, '2099-01-15');
  school  := pg_temp.zz_loan('school_plan', 'zz school', 'nominal', 2000, 0, 10, 200, 15, '2099-09-15', p_counts => false);
  paid    := pg_temp.zz_loan('personal_loan', 'zz paid', 'nominal', 1000, 12, 12, 88.85, 15, '2098-06-15');
  feb     := pg_temp.zz_loan('personal_loan', 'zz feb', 'nominal', 1000, 12, 12, 88.85, 31, '2099-01-31');
  early   := pg_temp.zz_loan('personal_loan', 'zz early', 'nominal', 5000, 12, 24, 235.37, 15, '2100-01-15');
  closed  := pg_temp.zz_loan('personal_loan', 'zz closed', 'nominal', 1000, 12, 12, 88.85, 15, '2099-01-15', p_closed => '2099-11-30');
  prepaid := pg_temp.zz_loan('personal_loan', 'zz prepaid', 'nominal', 10000, 12, 36, 332.14, 15, '2099-01-15');
  flatpaid := pg_temp.zz_loan('card_extrafinancing', 'zz flatpaid', 'flat', 6000, 10, 24, 305, 15, '2099-07-15', 5, p_parent => card);
  lowballoon := pg_temp.zz_loan('auto_loan', 'zz lowballoon', 'nominal', 20000, 9, 60, 348.88, 15, '2099-01-15', 0, 5000);
  zeroballoon := pg_temp.zz_loan('personal_loan', 'zz zeroballoon', 'nominal', 1200, 0, 12, 50, 15, '2099-08-15', 0, 600);
  paidahead := pg_temp.zz_loan('personal_loan', 'zz paidahead', 'nominal', 1200, 0, 24, 50, 15, '2099-01-15');
  paydaysnap := pg_temp.zz_loan('personal_loan', 'zz paydaysnap', 'nominal', 1200, 0, 24, 50, 15, '2099-01-15');

  PERFORM pg_temp.zz_snap(nom, '2099-12-20', 7055.88, 12);
  PERFORM pg_temp.zz_snap(derived, '2099-12-10', 7314.88);
  PERFORM pg_temp.zz_snap(mort, '2099-12-20', 195056.50, 24);
  PERFORM pg_temp.zz_snap(small, '2099-12-01', 529.91, 6);
  PERFORM pg_temp.zz_snap(ahead, '2099-12-20', 6555.88, 12);
  PERFORM pg_temp.zz_snap(never, '2099-12-20', 10000, 0);
  PERFORM pg_temp.zz_snap(card, '2099-10-05', 1000, NULL, 'statement');
  PERFORM pg_temp.zz_snap(card, '2099-11-05', 1100, NULL, 'statement');
  PERFORM pg_temp.zz_snap(card, '2099-11-20', 1150);
  PERFORM pg_temp.zz_snap(zero, '2099-12-20', 800, 4);
  PERFORM pg_temp.zz_snap(flat, '2099-12-20', 4500, 6);
  PERFORM pg_temp.zz_snap(balloon, '2099-12-20', 17512.49, 12);
  PERFORM pg_temp.zz_snap(noterms, '2099-12-01', 300);
  PERFORM pg_temp.zz_snap(school, '2099-12-20', 1200, 4);
  PERFORM pg_temp.zz_snap(paid, '2099-12-01', 0, 12);
  PERFORM pg_temp.zz_snap(feb, '2099-03-01', 841.51);
  PERFORM pg_temp.zz_snap(early, '2099-12-20', 5000);
  PERFORM pg_temp.zz_snap(closed, '2099-11-01', 500, 10);
  PERFORM pg_temp.zz_snap(prepaid, '2099-12-20', 0, 12);
  PERFORM pg_temp.zz_snap(flatpaid, '2099-12-20', 0, 6);
  PERFORM pg_temp.zz_snap(lowballoon, '2099-12-20', 4000, 12);
  PERFORM pg_temp.zz_snap(zeroballoon, '2099-12-20', 400, 4);
  PERFORM pg_temp.zz_snap(paidahead, '2099-12-10', 600, 12);
  PERFORM pg_temp.zz_snap(paydaysnap, '2099-12-15', 650, 11);

  CREATE TEMP TABLE zz_ls ON COMMIT DROP AS SELECT * FROM public.loan_status('2099-12-20');

  SELECT * INTO r FROM zz_ls WHERE item_id = nom;
  results := results || format(' nom_curve=%s', r.installments_paid = 12 AND r.theoretical_balance = 7055.88 AND r.deviation = 0 AND r.status = 'on_track');
  results := results || format(' nom_left=%s', r.remaining_installments = 24 AND r.estimated_end_date = '2101-12-15' AND r.next_payment_date = '2100-01-15');
  results := results || format(' nom_cost=%s', r.remaining_interest = 915.61 AND r.remaining_fees = 0 AND r.effective_monthly_pct = 1.0000);

  SELECT * INTO r FROM zz_ls WHERE item_id = derived;
  results := results || format(' derived_k=%s', r.installments_paid = 11 AND r.theoretical_balance = 7314.88 AND r.status = 'on_track');

  SELECT * INTO r FROM zz_ls WHERE item_id = mort;
  results := results || format(' mort_above_by_dollars=%s', r.status = 'above_schedule' AND r.deviation = 120.00 AND r.deviation_pct = 0.06);
  results := results || format(' mort_fees=%s', r.remaining_installments = 337 AND r.remaining_fees = 8425.00 AND r.effective_monthly_pct = 0.5128);

  SELECT * INTO r FROM zz_ls WHERE item_id = small;
  results := results || format(' small_above_by_pct=%s', r.status = 'above_schedule' AND r.deviation = 15.00 AND r.deviation_pct = 2.91);

  SELECT * INTO r FROM zz_ls WHERE item_id = ahead;
  results := results || format(' ahead=%s', r.status = 'ahead' AND r.deviation = -500.00);

  SELECT * INTO r FROM zz_ls WHERE item_id = never;
  results := results || format(' never_ends=%s', r.status = 'never_ends' AND r.remaining_installments IS NULL
    AND r.estimated_end_date IS NULL AND r.remaining_interest IS NULL AND r.next_payment_date = '2100-01-15');

  SELECT * INTO r FROM zz_ls WHERE item_id = card;
  results := results || format(' card_statements=%s', r.status = 'revolving' AND r.balance = 1150 AND r.last_statement_balance = 1100
    AND r.prev_statement_balance = 1000 AND r.statement_change = 100.00 AND r.theoretical_balance IS NULL);
  results := results || format(' card_payoff=%s', r.remaining_installments = 7 AND r.remaining_interest = 131.15
    AND r.effective_monthly_pct = 3.0000 AND r.next_payment_date = '2099-12-20' AND r.estimated_end_date = '2100-06-20');

  SELECT * INTO r FROM zz_ls WHERE item_id = zero;
  results := results || format(' zero_rate=%s', r.theoretical_balance = 800 AND r.remaining_installments = 8
    AND r.remaining_interest = 0 AND r.effective_monthly_pct = 0 AND r.status = 'on_track');

  SELECT * INTO r FROM zz_ls WHERE item_id = flat;
  results := results || format(' flat=%s', r.theoretical_balance = 4500 AND r.remaining_installments = 18
    AND r.remaining_interest = 900.00 AND r.remaining_fees = 90.00 AND r.effective_monthly_pct = 1.2222);

  SELECT * INTO r FROM zz_ls WHERE item_id = balloon;
  results := results || format(' balloon=%s', r.theoretical_balance = 17512.49 AND r.remaining_installments = 48
    AND r.remaining_interest = 4233.35 AND r.status = 'on_track');

  -- Below the balloon the balance itself is what is left: no installments, interest or fees,
  -- never the gap between the balloon and the balance.
  SELECT * INTO r FROM zz_ls WHERE item_id = lowballoon;
  results := results || format(' balloon_below_balance=%s', r.balance = 4000 AND r.remaining_installments = 0
    AND r.remaining_interest = 0 AND r.remaining_fees = 0 AND r.estimated_end_date IS NULL
    AND r.next_payment_date = '2100-01-15' AND r.status = 'ahead');
  SELECT * INTO r FROM zz_ls WHERE item_id = zeroballoon;
  results := results || format(' zero_rate_balloon_below_balance=%s', r.balance = 400 AND r.remaining_installments = 0
    AND r.remaining_interest = 0 AND r.estimated_end_date IS NULL AND r.status = 'ahead');

  -- An installment paid before its due date is not the next payment, and the payoff month
  -- counts from the first unpaid installment.
  SELECT * INTO r FROM zz_ls WHERE item_id = paidahead;
  results := results || format(' paid_ahead_end=%s', r.installments_paid = 12 AND r.theoretical_balance = 600
    AND r.remaining_installments = 12 AND r.next_payment_date = '2100-01-15' AND r.estimated_end_date = '2100-12-15'
    AND r.status = 'on_track');
  SELECT * INTO r FROM public.loan_status('2099-12-12') WHERE item_id = paidahead;
  results := results || format(' paid_ahead_next=%s', r.next_payment_date = '2100-01-15' AND r.estimated_end_date = '2100-12-15');

  -- A snapshot taken on the payment day before paying: that day's installment is still one of
  -- the 13 left, so the payoff month does not slip to the next year.
  SELECT * INTO r FROM zz_ls WHERE item_id = paydaysnap;
  results := results || format(' payday_snapshot_end=%s', r.installments_paid = 11 AND r.theoretical_balance = 650
    AND r.remaining_installments = 13 AND r.estimated_end_date = '2100-12-15' AND r.status = 'on_track');
  SELECT * INTO r FROM public.loan_status('2099-12-15') WHERE item_id = paydaysnap;
  results := results || format(' payday_snapshot_next=%s', r.next_payment_date = '2099-12-15' AND r.estimated_end_date = '2100-12-15');

  SELECT * INTO r FROM zz_ls WHERE item_id = noterms;
  results := results || format(' no_terms=%s', r.status = 'no_terms' AND r.balance = 300);
  SELECT * INTO r FROM zz_ls WHERE item_id = nosnap;
  results := results || format(' no_snapshot=%s', r.status = 'no_snapshot' AND r.balance IS NULL AND r.next_payment_date = '2100-01-15');
  SELECT * INTO r FROM zz_ls WHERE item_id = school;
  results := results || format(' school_listed=%s', NOT r.counts_as_debt AND r.status = 'on_track');

  SELECT * INTO r FROM zz_ls WHERE item_id = paid;
  results := results || format(' paid_off=%s', r.balance = 0 AND r.theoretical_balance = 0 AND r.remaining_installments = 0
    AND r.effective_monthly_pct IS NULL AND r.estimated_end_date IS NULL AND r.next_payment_date IS NULL AND r.status = 'on_track');

  SELECT * INTO r FROM zz_ls WHERE item_id = feb;
  results := results || format(' feb_clamp=%s', r.installments_paid = 2 AND r.theoretical_balance = 841.51);
  results := results || format(' feb_next=%s', (SELECT next_payment_date FROM public.loan_status('2099-02-27') WHERE item_id = feb) = '2099-02-28');

  SELECT * INTO r FROM zz_ls WHERE item_id = early;
  results := results || format(' before_first_payment=%s', r.installments_paid = 0 AND r.theoretical_balance = 5000 AND r.status = 'on_track');

  results := results || format(' closed_hidden=%s', NOT EXISTS (SELECT 1 FROM zz_ls WHERE item_id = closed));

  SELECT * INTO r FROM zz_ls WHERE item_id = prepaid;
  results := results || format(' prepaid_done=%s', r.balance = 0 AND r.remaining_installments = 0 AND r.remaining_interest = 0
    AND r.remaining_fees = 0 AND r.estimated_end_date IS NULL AND r.next_payment_date IS NULL AND r.effective_monthly_pct IS NULL);
  SELECT * INTO r FROM zz_ls WHERE item_id = flatpaid;
  results := results || format(' flat_prepaid_done=%s', r.balance = 0 AND r.remaining_installments = 0 AND r.remaining_interest = 0
    AND r.remaining_fees = 0 AND r.estimated_end_date IS NULL AND r.next_payment_date IS NULL AND r.effective_monthly_pct IS NULL);

  results := results || format(' schedule_rows=%s', (SELECT count(*) FROM public.loan_schedule(nom)) = 36);
  results := results || format(' schedule_first=%s', (SELECT due_date FROM public.loan_schedule(nom) WHERE installment = 1) = '2099-01-15');
  results := results || format(' schedule_k12=%s', (SELECT theoretical_balance FROM public.loan_schedule(nom) WHERE installment = 12) = 7055.88);
  results := results || format(' schedule_last=%s', (SELECT due_date = '2101-12-15' AND abs(theoretical_balance) < 0.5
    FROM public.loan_schedule(nom) WHERE installment = 36));
  results := results || format(' schedule_flat_end=%s', (SELECT theoretical_balance FROM public.loan_schedule(flat) WHERE installment = 24) = 0);
  results := results || format(' schedule_balloon_end=%s', (SELECT abs(theoretical_balance - 5000) < 0.5
    FROM public.loan_schedule(balloon) WHERE installment = 60));
  results := results || format(' schedule_feb=%s', (SELECT due_date FROM public.loan_schedule(feb) WHERE installment = 2) = '2099-02-28');
  results := results || format(' schedule_revolving_empty=%s', (SELECT count(*) FROM public.loan_schedule(card)) = 0);

  BEGIN
    PERFORM set_config('role', 'authenticated', true);
    PERFORM set_config('request.jwt.claims', json_build_object('sub', other_uid, 'role', 'authenticated')::text, true);
    results := results || format(' other_no_loans=%s', (SELECT count(*) FROM public.loan_status('2099-12-20')) = 0);
    results := results || format(' other_no_schedule=%s', (SELECT count(*) FROM public.loan_schedule(nom)) = 0);
    RAISE EXCEPTION USING ERRCODE = 'ZZ001', MESSAGE = 'authenticated phase done';
  EXCEPTION WHEN SQLSTATE 'ZZ001' THEN NULL;
  END;

  RAISE EXCEPTION 'LOAN STATUS CHECK RESULTS:%', results;
END $$;
