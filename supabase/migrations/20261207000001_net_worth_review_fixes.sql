-- Net worth and loans fixes from the PR #41 review.
-- Fixes 20261201000001_net_worth_loans.sql, already applied in production, so the
-- functions are replaced here instead.
-- Checks: supabase/checks/loan_status_check.sql and supabase/checks/net_worth_check.sql.
--
-- loan_status() keeps its signature and columns. net_worth_by_month() gains a last
-- column, items_with_balance; the web reads it when present and falls back to the totals
-- when it is not, so the web works before and after this migration.
--
-- 1. A balance below the balloon is all that is left.
--    A prepayment can bring a nominal loan's balance B below its balloon_amount FV. The
--    payoff target was still FV, so n_rest clamped to 0 while remaining_interest came out
--    as FV - B: the gap between the balloon and the balance, not interest. The target is
--    now least(FV, B): with B below FV nothing but B is left, so no installments, interest
--    or fees remain and there is no estimated end date. Loans with B >= FV do not change.
--    Checks: balloon_below_balance, zero_rate_balloon_below_balance.
--
-- 2. The next payment and the payoff month follow the installments paid (k).
--    next_payment_date took the first due date on or after p_as_of, and the estimated end
--    date counted from the first due date strictly after the snapshot, whatever the
--    snapshot's installments_paid said. An installment paid before its due date still
--    showed as the next payment and the end came a month early; a snapshot taken on the
--    payment day before paying skipped that day's installment and the end came a month
--    late. For nominal and flat loans both now start at installment k + 1 (capped at the
--    last one) while it is not overdue at the snapshot. Loans behind on payments and
--    cards keep the next due date after the snapshot.
--    Checks: paid_ahead_end, paid_ahead_next, payday_snapshot_end, payday_snapshot_next.
--
-- 3. net_worth_by_month() tells a balance of 0 from an item without one.
--    Totals of 0 looked the same whether every balance was 0 (last debt paid off) or
--    nothing had been loaded, so the Overview cards disappeared after a payoff and could
--    not compare against a month at 0. items_with_balance counts the items that have a
--    balance at the cutoff, 0 included. Adding a column changes the return type, so the
--    function is dropped and created again with the same grants.
--    Checks: oct_items_with_balance, nov_items_with_balance, zero_balance_counts.

BEGIN;

CREATE OR REPLACE FUNCTION public.loan_status(
  p_as_of date DEFAULT (now() AT TIME ZONE 'America/Panama')::date
)
RETURNS TABLE (
  item_id bigint,
  name text,
  type text,
  institution text,
  last4 text,
  counts_as_debt boolean,
  parent_item_id bigint,
  secured_by_item_id bigint,
  sort_order int,
  as_of date,
  balance numeric,
  source text,
  rate_basis text,
  annual_rate numeric,
  original_amount numeric,
  term_months int,
  payment_amount numeric,
  fixed_monthly_fees numeric,
  payment_day int,
  verified_on date,
  installments_paid int,
  theoretical_balance numeric,
  deviation numeric,
  deviation_pct numeric,
  remaining_installments int,
  estimated_end_date date,
  next_payment_date date,
  remaining_interest numeric,
  remaining_fees numeric,
  effective_monthly_pct numeric,
  last_statement_balance numeric,
  prev_statement_balance numeric,
  statement_change numeric,
  status text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH base AS (
    SELECT
      bl.item_id AS id,
      bl.name AS item_name,
      bl.type AS item_type,
      bl.institution AS inst,
      bl.last4 AS l4,
      bl.counts_as_debt AS is_debt,
      bl.parent_item_id AS parent_id,
      bl.secured_by_item_id AS secured_id,
      bl.sort_order AS ord,
      bl.as_of AS snap_date,
      bl.balance AS bal,
      bl.source AS src,
      bl.installments_paid AS snap_paid,
      t.item_id IS NOT NULL AS has_terms,
      t.rate_basis AS basis,
      t.annual_rate AS rate,
      t.original_amount AS p,
      t.term_months AS n,
      t.payment_amount AS pay,
      t.fixed_monthly_fees AS fees,
      t.payment_day AS pday,
      t.first_payment_on AS first_due,
      t.verified_on AS verified,
      -- Payoff target: the balloon, or the balance when a prepayment left it below the balloon.
      least(coalesce(t.balloon_amount, 0), bl.balance) AS fv,
      t.annual_rate / 1200 AS r,
      t.payment_amount - t.fixed_monthly_fees AS a
    FROM public.balance_latest(p_as_of) bl
    LEFT JOIN loan_terms t ON t.item_id = bl.item_id
    WHERE bl.kind = 'liability'
  ),
  with_k AS (
    SELECT
      b.*,
      CASE WHEN b.basis IN ('nominal', 'flat') AND b.bal IS NOT NULL THEN
        least(greatest(coalesce(
          b.snap_paid,
          (SELECT count(*)::int FROM generate_series(1, b.n) AS i
           WHERE public.loan_due_date(b.first_due, b.pday, i) <= b.snap_date)
        ), 0), b.n)
      END AS k
    FROM base b
  ),
  calc AS (
    SELECT
      w.*,
      public.loan_theoretical_balance(w.basis, w.p, w.rate, w.n, w.a, w.k) AS theo,
      CASE
        WHEN w.bal IS NULL THEN NULL
        WHEN w.bal = 0 THEN 0
        WHEN w.basis = 'flat' THEN (w.n - w.k)::numeric
        WHEN w.basis IN ('nominal', 'revolving_monthly') AND w.pay IS NOT NULL THEN
          CASE
            WHEN w.r = 0 THEN greatest((w.bal - w.fv) / w.a, 0)
            WHEN w.a <= w.bal * w.r OR w.a <= w.fv * w.r THEN NULL
            ELSE greatest(ln((w.a - w.fv * w.r) / (w.a - w.bal * w.r)) / ln(1 + w.r), 0)
          END
      END AS n_rest
    FROM with_k w
  ),
  dates AS (
    SELECT
      c.*,
      ceil(round(c.n_rest, 2))::int AS left_n,
      CASE
        WHEN c.bal = 0 THEN NULL
        -- Installments already paid at the snapshot (k) are skipped, even before their due date.
        WHEN c.basis IN ('nominal', 'flat') THEN
          (SELECT min(d) FROM (
             SELECT public.loan_due_date(c.first_due, c.pday, i) AS d
             FROM generate_series(least(coalesce(c.k, 0) + 1, c.n), c.n) AS i
           ) due WHERE due.d >= p_as_of)
        WHEN c.basis = 'revolving_monthly' AND c.pday IS NOT NULL THEN
          (SELECT min(d) FROM (VALUES
             (public.loan_day_in_month(p_as_of, c.pday)),
             (public.loan_day_in_month((p_as_of + interval '1 month')::date, c.pday))
           ) due(d) WHERE due.d >= p_as_of)
      END AS next_due,
      -- Due date the payoff count starts from.
      CASE
        WHEN c.bal IS NULL OR c.pday IS NULL THEN NULL
        -- First unpaid installment (k + 1) unless it is overdue at the snapshot: due on the
        -- snapshot day itself (snapshot taken before paying) or later (paid ahead).
        WHEN c.k IS NOT NULL
             AND public.loan_due_date(c.first_due, c.pday, least(c.k + 1, c.n)) >= c.snap_date THEN
          public.loan_due_date(c.first_due, c.pday, least(c.k + 1, c.n))
        -- Behind on payments, or a card: the next due date after the snapshot.
        ELSE greatest(
          (SELECT min(d) FROM (VALUES
             (public.loan_day_in_month(c.snap_date, c.pday)),
             (public.loan_day_in_month((c.snap_date + interval '1 month')::date, c.pday))
           ) due(d) WHERE due.d > c.snap_date),
          c.first_due
        )
      END AS due_after_snap,
      (SELECT array_agg(st.balance ORDER BY st.as_of DESC) FROM (
         SELECT bs.balance, bs.as_of FROM balance_snapshots bs
         WHERE bs.item_id = c.id AND bs.source = 'statement' AND bs.as_of <= p_as_of
         ORDER BY bs.as_of DESC LIMIT 2
       ) st) AS stmts
    FROM calc c
  ),
  final AS (
    SELECT
      d.*,
      round(d.bal - d.theo, 2) AS dev,
      round((d.bal - d.theo) / nullif(d.theo, 0) * 100, 2) AS dev_pct
    FROM dates d
  )
  SELECT
    f.id,
    f.item_name,
    f.item_type,
    f.inst,
    f.l4,
    f.is_debt,
    f.parent_id,
    f.secured_id,
    f.ord,
    f.snap_date,
    f.bal,
    f.src,
    f.basis,
    f.rate,
    f.p,
    f.n,
    f.pay,
    f.fees,
    f.pday,
    f.verified,
    f.k,
    f.theo,
    f.dev,
    f.dev_pct,
    f.left_n,
    CASE WHEN f.left_n > 0 AND f.due_after_snap IS NOT NULL THEN
      public.loan_day_in_month((f.due_after_snap + make_interval(months => f.left_n - 1))::date, f.pday)
    END,
    f.next_due,
    CASE
      WHEN f.n_rest IS NULL THEN NULL
      WHEN f.bal = 0 THEN 0
      WHEN f.basis = 'flat' THEN round(f.p * f.r * (f.n - f.k), 2)
      ELSE round(f.a * f.n_rest + f.fv - f.bal, 2)
    END,
    round(f.fees * f.left_n, 2),
    CASE
      WHEN NOT f.has_terms OR f.bal IS NULL OR f.bal = 0 THEN NULL
      WHEN f.basis = 'flat' THEN round((f.p * f.r + f.fees) / f.bal * 100, 4)
      ELSE round((f.bal * f.r + f.fees) / f.bal * 100, 4)
    END,
    f.stmts[1],
    f.stmts[2],
    f.stmts[1] - f.stmts[2],
    CASE
      WHEN f.bal IS NULL THEN 'no_snapshot'
      WHEN NOT f.has_terms THEN 'no_terms'
      WHEN f.r > 0 AND f.pay IS NOT NULL AND f.a <= f.bal * f.r THEN 'never_ends'
      WHEN f.basis = 'revolving_monthly' THEN 'revolving'
      WHEN f.dev > 100 OR f.dev_pct > 2 THEN 'above_schedule'  -- DEVIATION_USD, DEVIATION_PCT
      WHEN f.dev < -100 OR f.dev_pct < -2 THEN 'ahead'
      ELSE 'on_track'
    END
  FROM final f
  ORDER BY f.is_debt DESC, f.ord, f.item_name;
$$;

COMMENT ON FUNCTION public.loan_status(date) IS 'Every liability at p_as_of: balance against its schedule, installments and interest left, effective monthly cost, card statements and a status. Source of the Préstamos page.';

REVOKE ALL ON FUNCTION public.loan_status(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.loan_status(date) TO authenticated, service_role;

-- 3. net_worth_by_month() with items_with_balance -----------------------------
-- Same as in 20261201000001 plus the last column: items with a balance at the cutoff, 0 included.

DROP FUNCTION IF EXISTS public.net_worth_by_month(date, date);

CREATE FUNCTION public.net_worth_by_month(
  p_from date,
  p_to date DEFAULT (now() AT TIME ZONE 'America/Panama')::date
)
RETURNS TABLE (
  month_start date,
  cutoff date,
  liquid_assets numeric,
  retirement_assets numeric,
  illiquid_assets numeric,
  total_assets numeric,
  debt_total numeric,
  secured_debt numeric,
  unsecured_debt numeric,
  non_debt_liabilities numeric,
  net_worth_total numeric,
  net_worth_liquid numeric,
  has_estimates boolean,
  stale_items int,
  missing_items int,
  items_with_balance int
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH months AS (
    SELECT
      m::date AS m_start,
      least((m + interval '1 month' - interval '1 day')::date, p_to) AS m_cutoff
    FROM generate_series(
      date_trunc('month', p_from::timestamp),
      date_trunc('month', p_to::timestamp),
      interval '1 month'
    ) AS m
  ),
  sums AS (
    SELECT
      mo.m_start,
      mo.m_cutoff,
      coalesce(sum(bl.balance) FILTER (WHERE bl.kind = 'asset' AND bl.liquidity = 'liquid'), 0) AS liquid,
      coalesce(sum(bl.balance) FILTER (WHERE bl.kind = 'asset' AND bl.liquidity = 'retirement'), 0) AS retirement,
      coalesce(sum(bl.balance) FILTER (WHERE bl.kind = 'asset' AND bl.liquidity = 'illiquid'), 0) AS illiquid,
      coalesce(sum(bl.balance) FILTER (WHERE bl.kind = 'liability' AND bl.counts_as_debt
        AND bl.secured_by_item_id IS NOT NULL), 0) AS secured,
      coalesce(sum(bl.balance) FILTER (WHERE bl.kind = 'liability' AND bl.counts_as_debt
        AND bl.secured_by_item_id IS NULL), 0) AS unsecured,
      coalesce(sum(bl.balance) FILTER (WHERE bl.kind = 'liability' AND NOT bl.counts_as_debt), 0) AS non_debt,
      coalesce(bool_or(bl.is_estimate), false) AS estimates,
      count(*) FILTER (WHERE bl.balance IS NOT NULL AND bl.days_since_update > 45)::int AS stale,  -- STALE_MONTH_DAYS
      count(*) FILTER (WHERE bl.item_id IS NOT NULL AND bl.balance IS NULL)::int AS missing,
      count(*) FILTER (WHERE bl.balance IS NOT NULL)::int AS with_balance
    FROM months mo
    LEFT JOIN LATERAL public.balance_latest(mo.m_cutoff) bl ON true
    GROUP BY mo.m_start, mo.m_cutoff
  )
  SELECT
    s.m_start,
    s.m_cutoff,
    s.liquid,
    s.retirement,
    s.illiquid,
    s.liquid + s.retirement + s.illiquid,
    s.secured + s.unsecured,
    s.secured,
    s.unsecured,
    s.non_debt,
    s.liquid + s.retirement + s.illiquid - s.secured - s.unsecured,
    s.liquid - s.unsecured,
    s.estimates,
    s.stale,
    s.missing,
    s.with_balance
  FROM sums s
  ORDER BY s.m_start;
$$;

COMMENT ON FUNCTION public.net_worth_by_month(date, date) IS 'Monthly assets, debts, total and liquid net worth, with stale, missing and with-balance item counts. Source of the Patrimonio chart and the Overview cards.';

REVOKE ALL ON FUNCTION public.net_worth_by_month(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.net_worth_by_month(date, date) TO authenticated, service_role;

COMMIT;
