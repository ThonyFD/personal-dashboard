-- Late-fee payment alerts for Control Mensual.
-- Design: docs/superpowers/specs/2026-11-29-late-fee-alerts-design.md
--
-- Some payments charge a late fee ("recargo por mora") when paid after their
-- due date. The generic reminder stops listing a payment once it is overdue,
-- which is exactly when the fee starts. The owner now flags those payments
-- ("Genera recargo") with "Avisar X dias antes", and gets a dedicated daily
-- push and an in-app banner from X days before the due date until the row is
-- marked paid.
--
-- All rules live here so the daily sender, the web and Android always agree:
--   get_late_fee_alerts()  what alerts today (Panama date, overdue included)
--   set_late_fee(...)      writes the flag, optionally to later months with the
--                          same description; never touches `day`
-- Flagged rows leave the generic reminder (get_pending_payments_next_days).
--
-- The database runs in UTC, so "today" is the Panama date, never CURRENT_DATE:
-- after 7:00 PM Panama, CURRENT_DATE is already tomorrow. get_late_fee_alerts
-- takes p_today only so supabase/checks/late_fee_alerts_check.sql can pin a
-- date; clients call it with no arguments.

BEGIN;

ALTER TABLE public.manual_transactions
  ADD COLUMN late_fee boolean NOT NULL DEFAULT false,
  ADD COLUMN alert_days_before smallint NOT NULL DEFAULT 7
    CONSTRAINT manual_transactions_alert_days_range CHECK (alert_days_before BETWEEN 1 AND 31);

CREATE OR REPLACE FUNCTION public.get_late_fee_alerts(
  p_today date DEFAULT (now() AT TIME ZONE 'America/Panama')::date
)
RETURNS TABLE(id integer, description text, amount numeric, due_date date, days_until integer)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  SELECT t.id, t.description::text, t.amount, t.due_date, (t.due_date - p_today)::integer AS days_until
  FROM (
    SELECT m.id, m.description, m.amount, m.alert_days_before,
           public.manual_transaction_due_date(m.year, m.month, m.day) AS due_date
    FROM public.manual_transactions m
    WHERE m.is_paid = false AND m.late_fee
  ) t
  WHERE t.due_date IS NOT NULL
    AND t.due_date - t.alert_days_before <= p_today
  ORDER BY t.due_date, t.id;
$$;

COMMENT ON FUNCTION public.get_late_fee_alerts(date) IS
  'Unpaid late-fee rows whose alert window has opened as of p_today (default: today in America/Panama), overdue ones included until paid. days_until is negative when overdue.';

CREATE OR REPLACE FUNCTION public.set_late_fee(
  p_id integer,
  p_late_fee boolean,
  p_alert_days_before integer,
  p_apply_forward boolean
)
RETURNS TABLE(updated integer, forward_missing_day integer)
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  src_description text;
  src_period integer;
  fwd_count integer := 0;
  fwd_missing integer := 0;
BEGIN
  SELECT m.description, m.year * 12 + m.month
    INTO src_description, src_period
  FROM public.manual_transactions m
  WHERE m.id = p_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'manual transaction % not found', p_id USING ERRCODE = 'no_data_found';
  END IF;

  UPDATE public.manual_transactions m
  SET late_fee = p_late_fee, alert_days_before = p_alert_days_before
  WHERE m.id = p_id;

  IF p_apply_forward THEN
    WITH fwd AS (
      UPDATE public.manual_transactions m
      SET late_fee = p_late_fee, alert_days_before = p_alert_days_before
      WHERE lower(btrim(m.description)) = lower(btrim(src_description))
        AND m.year * 12 + m.month > src_period
      RETURNING m.is_paid, public.manual_transaction_due_date(m.year, m.month, m.day) AS due_date
    )
    SELECT count(*)::integer,
           count(*) FILTER (WHERE fwd.is_paid = false AND fwd.due_date IS NULL)::integer
      INTO fwd_count, fwd_missing
    FROM fwd;
  END IF;

  updated := 1 + fwd_count;
  forward_missing_day := CASE WHEN p_late_fee THEN fwd_missing ELSE 0 END;
  RETURN NEXT;
END;
$$;

COMMENT ON FUNCTION public.set_late_fee(integer, boolean, integer, boolean) IS
  'Sets late_fee and alert_days_before on one manual_transactions row and, when p_apply_forward, on later months with the same description (case and outer spaces ignored). Never changes day. forward_missing_day counts later unpaid rows flagged without a valid due date.';

-- Same body as 20261126000001, plus AND NOT m.late_fee: flagged rows are
-- reminded by the late-fee push only.
CREATE OR REPLACE FUNCTION public.get_pending_payments_next_days(p_days integer DEFAULT 4)
RETURNS TABLE(id bigint, description text, amount numeric, due_date date, days_ahead integer)
LANGUAGE sql
STABLE
AS $$
  SELECT t.id, t.description, t.amount, t.due_date, (t.due_date - CURRENT_DATE)::integer AS days_ahead
  FROM (
    SELECT m.id, m.description, m.amount,
           public.manual_transaction_due_date(m.year, m.month, m.day) AS due_date
    FROM public.manual_transactions m
    WHERE m.is_paid = false AND NOT m.late_fee
  ) t
  WHERE t.due_date BETWEEN CURRENT_DATE AND CURRENT_DATE + p_days
  ORDER BY t.due_date;
$$;

-- Same lockdown as the rest of public: no PUBLIC or anon execute.
REVOKE EXECUTE ON FUNCTION public.get_late_fee_alerts(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_late_fee_alerts(date) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.set_late_fee(integer, boolean, integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_late_fee(integer, boolean, integer, boolean) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.get_pending_payments_next_days(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_pending_payments_next_days(integer) TO authenticated, service_role;

-- Self check: a crash on the real rows aborts the migration.
DO $$
DECLARE
  n bigint;
BEGIN
  SELECT count(*) INTO n FROM public.get_late_fee_alerts();
  SELECT count(*) INTO n FROM public.get_pending_payments_next_days(4);
END $$;

COMMIT;
