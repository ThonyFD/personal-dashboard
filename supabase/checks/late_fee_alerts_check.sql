-- Late-fee alerts check. NOT a migration: run by hand after
-- 20261129000001_late_fee_alerts.sql (Supabase SQL editor, or
-- `supabase db query --linked -f supabase/checks/late_fee_alerts_check.sql`).
-- Nothing to fill in.
--
-- Everything runs in one DO block that always ends with an exception, so every
-- test row is rolled back. Test rows live in 2099 and every alert assertion is
-- filtered to their ids, so real rows never mix in. The results are in the
-- error message:
--   "LATE FEE CHECK RESULTS: name=t ..." Every check must say t (true).
--
-- Scenario, as of 2099-06-10:
--   Tarjeta prueba   2099-05 day 5, 2099-06 day 15 (source), 2099-07 day 15,
--                    2099-08 "  TARJETA PRUEBA " with no day. All unpaid, unflagged.
--   Luz prueba       2099-06 day 12, unpaid, flagged, alerts 3 days before.
--   Agua prueba      2099-06 day 31 (June has 30 days), unpaid, flagged, 20 days.
--   Gas prueba       2099-06 day 8, unpaid, flagged (7 days), overdue by 2 days.
--   Pagada prueba    2099-06 day 11, paid, flagged.
--   Otro prueba      2099-06 day 11, unpaid, not flagged.
-- After set_late_fee(Tarjeta 2099-06, true, 10, true) the alerts are, in order:
--   Gas -2, Luz 2, Tarjeta 2099-06 5, Agua 20.

DO $$
DECLARE
  t5 integer; t6 integer; t7 integer; t8 integer;
  luz integer; agua integer; gas integer; pagada integer; otro integer;
  test_ids integer[];
  r record;
  got text;
  ok boolean;
  results text := '';
BEGIN
  INSERT INTO public.manual_transactions (year, month, day, description, amount, is_paid)
  VALUES (2099, 5, 5, 'Tarjeta prueba', 100, false) RETURNING id INTO t5;
  INSERT INTO public.manual_transactions (year, month, day, description, amount, is_paid)
  VALUES (2099, 6, 15, 'Tarjeta prueba', 100, false) RETURNING id INTO t6;
  INSERT INTO public.manual_transactions (year, month, day, description, amount, is_paid)
  VALUES (2099, 7, 15, 'Tarjeta prueba', 100, false) RETURNING id INTO t7;
  INSERT INTO public.manual_transactions (year, month, day, description, amount, is_paid)
  VALUES (2099, 8, NULL, '  TARJETA PRUEBA ', 100, false) RETURNING id INTO t8;

  INSERT INTO public.manual_transactions (year, month, day, description, amount, is_paid, late_fee, alert_days_before)
  VALUES (2099, 6, 12, 'Luz prueba', 40, false, true, 3) RETURNING id INTO luz;
  INSERT INTO public.manual_transactions (year, month, day, description, amount, is_paid, late_fee, alert_days_before)
  VALUES (2099, 6, 31, 'Agua prueba', 20, false, true, 20) RETURNING id INTO agua;
  INSERT INTO public.manual_transactions (year, month, day, description, amount, is_paid, late_fee)
  VALUES (2099, 6, 8, 'Gas prueba', 15, false, true) RETURNING id INTO gas;
  INSERT INTO public.manual_transactions (year, month, day, description, amount, is_paid, late_fee)
  VALUES (2099, 6, 11, 'Pagada prueba', 30, true, true) RETURNING id INTO pagada;
  INSERT INTO public.manual_transactions (year, month, day, description, amount, is_paid)
  VALUES (2099, 6, 11, 'Otro prueba', 30, false) RETURNING id INTO otro;

  test_ids := ARRAY[t5, t6, t7, t8, luz, agua, gas, pagada, otro];

  -- Turning the flag on propagates forward only, case and space insensitive.
  SELECT * INTO r FROM public.set_late_fee(t6, true, 10, true);
  results := results || format(' set_on=%s', r.updated = 3 AND r.forward_missing_day = 1);

  results := results || format(' forward_only=%s', (
    SELECT bool_and(CASE m.id
      WHEN t5 THEN NOT m.late_fee AND m.alert_days_before = 7 AND m.day = 5
      WHEN t6 THEN m.late_fee AND m.alert_days_before = 10 AND m.day = 15
      WHEN t7 THEN m.late_fee AND m.alert_days_before = 10 AND m.day = 15
      WHEN t8 THEN m.late_fee AND m.alert_days_before = 10 AND m.day IS NULL
    END)
    FROM public.manual_transactions m
    WHERE m.id IN (t5, t6, t7, t8)
  ));

  -- Alert window, overdue first, in the order the function returns.
  SELECT string_agg(a.id || ':' || a.days_until, ',' ORDER BY a.ord) INTO got
  FROM public.get_late_fee_alerts('2099-06-10') WITH ORDINALITY
       AS a(id, description, amount, due_date, days_until, ord)
  WHERE a.id = ANY (test_ids);
  results := results || format(' alerts_window=%s',
    got IS NOT DISTINCT FROM format('%s:-2,%s:2,%s:5,%s:20', gas, luz, t6, agua));

  results := results || format(' short_month=%s', (
    SELECT a.due_date = date '2099-06-30'
    FROM public.get_late_fee_alerts('2099-06-10') a
    WHERE a.id = agua
  ) IS TRUE);

  results := results || format(' excludes_paid_unflagged_nodate=%s', NOT EXISTS (
    SELECT 1 FROM public.get_late_fee_alerts('2099-06-10') a
    WHERE a.id IN (pagada, otro, t8, t7, t5)
  ));

  -- Overdue rows keep alerting with no lower bound.
  results := results || format(' overdue_no_end=%s', (
    SELECT a.days_until = -2 - 365
    FROM public.get_late_fee_alerts('2100-06-10') a
    WHERE a.id = gas
  ) IS TRUE);

  -- The generic reminder uses CURRENT_DATE, so assert on its definition.
  results := results || format(' generic_excludes_flagged=%s',
    pg_get_functiondef('public.get_pending_payments_next_days(integer)'::regprocedure) LIKE '%NOT m.late_fee%');

  -- Turning the flag off without propagation leaves later months flagged.
  SELECT * INTO r FROM public.set_late_fee(t6, false, 10, false);
  results := results || format(' off_no_forward=%s',
    r.updated = 1 AND r.forward_missing_day = 0
    AND (SELECT NOT m.late_fee AND m.alert_days_before = 10 FROM public.manual_transactions m WHERE m.id = t6)
    AND (SELECT m.late_fee FROM public.manual_transactions m WHERE m.id = t7));

  -- Turning it off with propagation clears later months, and reports no missing day.
  SELECT * INTO r FROM public.set_late_fee(t6, false, 10, true);
  results := results || format(' off_forward=%s',
    r.updated = 3 AND r.forward_missing_day = 0
    AND (SELECT bool_and(NOT m.late_fee) FROM public.manual_transactions m WHERE m.id IN (t7, t8)));

  BEGIN
    PERFORM public.set_late_fee(-1, true, 7, false);
    ok := false;
  EXCEPTION WHEN OTHERS THEN
    ok := true;
  END;
  results := results || format(' missing_row=%s', ok);

  BEGIN
    UPDATE public.manual_transactions SET alert_days_before = 0 WHERE id = t6;
    ok := false;
  EXCEPTION WHEN check_violation THEN
    ok := true;
  END;
  results := results || format(' days_range=%s', ok);

  results := results || format(' panama_default=%s',
    pg_get_function_arguments('public.get_late_fee_alerts(date)'::regprocedure) LIKE '%America/Panama%');

  results := results || format(' no_anon_execute=%s',
    NOT has_function_privilege('anon', 'public.get_late_fee_alerts(date)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'public.set_late_fee(integer, boolean, integer, boolean)', 'EXECUTE')
    AND has_function_privilege('authenticated', 'public.get_late_fee_alerts(date)', 'EXECUTE')
    AND has_function_privilege('service_role', 'public.set_late_fee(integer, boolean, integer, boolean)', 'EXECUTE'));

  RAISE EXCEPTION 'LATE FEE CHECK RESULTS:%', results;
END $$;
