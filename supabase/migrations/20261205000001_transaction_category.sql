-- Per-transaction categories and seasonal budgets.
-- Design: docs/superpowers/specs/2026-12-05-transaction-category-design.md
--
-- A purchase can count toward a seasonal category without changing the
-- merchant's default category. Transactions inherit the merchant's category
-- unless tagged; own-account transfers stay uncategorized even when tagged.
-- Budgets can apply year-round or only in selected calendar months.

BEGIN;

ALTER TABLE public.transactions
  ADD COLUMN category_id bigint REFERENCES public.categories(id) ON DELETE SET NULL;

CREATE INDEX transactions_category_id_idx
  ON public.transactions (category_id) WHERE category_id IS NOT NULL;

COMMENT ON COLUMN public.transactions.category_id IS
  'Own category of this transaction. NULL: inherits the merchant''s.';

ALTER TABLE public.budgets
  ADD COLUMN active_months smallint[]
    CONSTRAINT budgets_active_months_valid CHECK (
      active_months IS NULL OR (
        cardinality(active_months) > 0
        AND array_ndims(active_months) = 1
        AND active_months <@ ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]
      )
    );

COMMENT ON COLUMN public.budgets.active_months IS
  'Calendar months (1 through 12) when this budget applies. NULL: all year.';

CREATE OR REPLACE VIEW public.v_transactions WITH (security_invoker = on) AS
SELECT
  t.id,
  t.txn_type,
  t.channel,
  t.amount,
  t.currency,
  t.merchant_name,
  t.txn_date,
  t.txn_timestamp,
  t.provider,
  t.card_last4,
  t.description,
  t.merchant_id,
  m.name AS merchant_normalized_name,
  m.category_id AS merchant_category_id,
  c.id AS category_id,
  c.name AS category_name,
  c.icon AS category_icon,
  c.color AS category_color,
  e.sender_email AS email_sender,
  e.subject AS email_subject,
  e.received_at AS email_received_at,
  COALESCE(m.is_own_account, false) AS merchant_is_own_account,
  t.category_id AS transaction_category_id
FROM public.transactions t
LEFT JOIN public.merchants m ON t.merchant_id = m.id
LEFT JOIN public.categories c ON c.id = CASE
  WHEN COALESCE(m.is_own_account, false) THEN NULL
  ELSE COALESCE(t.category_id, m.category_id)
END
LEFT JOIN public.emails e ON t.email_id = e.id;

CREATE OR REPLACE FUNCTION public.budget_status(
  p_as_of date DEFAULT (now() AT TIME ZONE 'America/Panama')::date
)
RETURNS TABLE (
  category_id bigint,
  label text,
  emoji text,
  monthly_limit numeric,
  spent numeric,
  remaining numeric,
  pct numeric,
  days_left int
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $budget_status$
  WITH bounds AS (
    SELECT
      date_trunc('month', p_as_of)::date AS month_start,
      (date_trunc('month', p_as_of) + interval '1 month')::date AS next_month
  ),
  spend AS (
    SELECT
      effective.category_id,
      sum(
        CASE WHEN upper(t.txn_type::text) = 'REFUND' THEN -abs(t.amount) ELSE abs(t.amount) END
      ) AS spent
    FROM transactions t
    LEFT JOIN merchants m ON m.id = t.merchant_id
    CROSS JOIN LATERAL (
      SELECT CASE
        WHEN COALESCE(m.is_own_account, false) THEN NULL
        ELSE COALESCE(t.category_id, m.category_id)
      END AS category_id
    ) effective
    CROSS JOIN bounds b
    WHERE t.txn_date >= b.month_start
      AND t.txn_date <= p_as_of
      AND upper(t.txn_type::text) IN ('PURCHASE', 'TRANSFER', 'REFUND')
      AND effective.category_id IS NOT NULL
    GROUP BY effective.category_id
  )
  SELECT
    bu.category_id,
    bu.label,
    bu.emoji,
    bu.monthly_limit,
    coalesce(s.spent, 0)::numeric AS spent,
    (bu.monthly_limit - coalesce(s.spent, 0))::numeric AS remaining,
    round(coalesce(s.spent, 0) / bu.monthly_limit * 100, 2) AS pct,
    (b.next_month - p_as_of)::int AS days_left
  FROM budgets bu
  CROSS JOIN bounds b
  LEFT JOIN spend s ON s.category_id = bu.category_id
  WHERE bu.is_active
    AND (bu.active_months IS NULL OR extract(month FROM p_as_of)::smallint = ANY (bu.active_months))
  ORDER BY bu.label;
$budget_status$;

COMMENT ON FUNCTION public.budget_status(date) IS
  'Spend by effective category vs cap for active budgets in the month of p_as_of. Skips own-account transactions and budgets outside their active months.';

REVOKE ALL ON FUNCTION public.budget_status(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.budget_status(date) TO authenticated, service_role;

COMMIT;
