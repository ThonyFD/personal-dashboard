-- Net worth and loans: what is owned and owed, with balance history and loan terms.
-- Design: docs/superpowers/specs/2026-11-30-net-worth-loans-design.md
--
-- Needs public.is_owner() from 20261102000001_app_owner.sql and
-- update_updated_at_column() from 20260407000002_post_restore.sql. Runs as one transaction.
-- Real balances, account aliases and loan terms are loaded by hand in the SQL editor
-- (template: supabase/examples/net_worth_setup.example.sql), never here: the repo is public.

BEGIN;

-- 1. Tables ------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.balance_items (
  id bigserial PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('asset', 'liability')),
  type text NOT NULL,
  name text NOT NULL,
  institution text,
  last4 text CHECK (last4 ~ '^[0-9]{4}$'),
  parent_item_id bigint REFERENCES public.balance_items(id),
  secured_by_item_id bigint REFERENCES public.balance_items(id),
  liquidity text CHECK (liquidity IN ('liquid', 'retirement', 'illiquid')),
  counts_as_debt boolean NOT NULL DEFAULT true,
  owner_scope text NOT NULL DEFAULT 'own' CHECK (owner_scope IN ('own', 'household')),
  is_active boolean NOT NULL DEFAULT true,
  opened_on date,
  closed_on date,
  notes text,
  sort_order int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT balance_items_type_matches_kind CHECK (
    (kind = 'asset' AND type IN ('cash', 'savings', 'pension', 'investment', 'property', 'vehicle', 'other'))
    OR (kind = 'liability' AND type IN (
      'mortgage', 'auto_loan', 'personal_loan', 'credit_card', 'card_installment',
      'card_extrafinancing', 'school_plan', 'other'))
  ),
  CONSTRAINT balance_items_liquidity_only_assets CHECK ((kind = 'asset') = (liquidity IS NOT NULL)),
  CONSTRAINT balance_items_closed_after_opened CHECK (closed_on IS NULL OR opened_on IS NULL OR closed_on >= opened_on)
);

COMMENT ON TABLE public.balance_items IS 'One row per thing owned (asset) or owed (liability). Only aliases and last 4 digits, never full account numbers.';
COMMENT ON COLUMN public.balance_items.parent_item_id IS 'Card installments and extrafinancing hang from their credit_card. The card balance excludes their principal.';
COMMENT ON COLUMN public.balance_items.secured_by_item_id IS 'Liability backed by an asset (mortgage by the house, auto loan by the car). Secured debt only subtracts inside total net worth, never from liquid net worth.';
COMMENT ON COLUMN public.balance_items.counts_as_debt IS 'false for liabilities with no cost that stay out of every debt total (school payment plan).';
COMMENT ON COLUMN public.balance_items.owner_scope IS 'Display only: own and household count the same. Third-party accounts are not loaded at all.';
COMMENT ON COLUMN public.balance_items.is_active IS 'false = entered by mistake, ignored everywhere. A closed account keeps is_active and gets closed_on.';
COMMENT ON COLUMN public.balance_items.closed_on IS 'The item stops counting from this date on. A renewed loan is a new item and the old one gets closed_on.';

CREATE TABLE IF NOT EXISTS public.balance_snapshots (
  id bigserial PRIMARY KEY,
  item_id bigint NOT NULL REFERENCES public.balance_items(id) ON DELETE CASCADE,
  as_of date NOT NULL,
  balance numeric(14, 2) NOT NULL CHECK (balance >= 0),
  source text NOT NULL CHECK (source IN ('online_banking', 'statement', 'app_screenshot', 'calculated', 'estimate')),
  installments_paid int CHECK (installments_paid >= 0),
  installments_total int CHECK (installments_total > 0),
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (item_id, as_of, source)
);

COMMENT ON TABLE public.balance_snapshots IS 'Balance history. Saving twice on the same day with the same source replaces the value (upsert).';
COMMENT ON COLUMN public.balance_snapshots.balance IS 'Always positive; kind gives the sign. Loans: principal owed today, without future interest. Cards: card balance without its children.';
COMMENT ON COLUMN public.balance_snapshots.source IS 'A card statement balance is a statement snapshot dated on the statement day.';

CREATE TABLE IF NOT EXISTS public.loan_terms (
  item_id bigint PRIMARY KEY REFERENCES public.balance_items(id) ON DELETE CASCADE,
  original_amount numeric(14, 2) CHECK (original_amount > 0),
  annual_rate numeric(7, 4) NOT NULL CHECK (annual_rate >= 0),
  rate_basis text NOT NULL CHECK (rate_basis IN ('nominal', 'flat', 'revolving_monthly')),
  term_months int CHECK (term_months > 0),
  payment_amount numeric(14, 2) CHECK (payment_amount > 0),
  payment_day int CHECK (payment_day BETWEEN 1 AND 31),
  first_payment_on date,
  fixed_monthly_fees numeric(12, 2) NOT NULL DEFAULT 0 CHECK (fixed_monthly_fees >= 0),
  min_payment_pct numeric(5, 2) CHECK (min_payment_pct >= 0),
  statement_day int CHECK (statement_day BETWEEN 1 AND 31),
  due_days_after_statement int CHECK (due_days_after_statement >= 0),
  balloon_amount numeric(14, 2) NOT NULL DEFAULT 0 CHECK (balloon_amount >= 0),
  prepayment_terms text,
  verified_on date,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT loan_terms_payment_above_fees CHECK (payment_amount IS NULL OR payment_amount > fixed_monthly_fees),
  CONSTRAINT loan_terms_amortizing_complete CHECK (
    rate_basis = 'revolving_monthly'
    OR (original_amount IS NOT NULL AND term_months IS NOT NULL AND payment_amount IS NOT NULL
        AND payment_day IS NOT NULL AND first_payment_on IS NOT NULL)
  )
);

COMMENT ON TABLE public.loan_terms IS 'Conditions of a liability with a payment plan. One row per item; a renewal is a new item, not a new version.';
COMMENT ON COLUMN public.loan_terms.annual_rate IS 'Percentage, as banks show it: 12 means 12 % a year. Monthly rate r = annual_rate / 100 / 12.';
COMMENT ON COLUMN public.loan_terms.rate_basis IS 'nominal: French amortization. flat: interest on the original amount every month, principal paid in equal parts. revolving_monthly: card, interest each month on the balance, no schedule.';
COMMENT ON COLUMN public.loan_terms.payment_amount IS 'Full installment the bank charges, fees included. Principal + interest = payment_amount - fixed_monthly_fees. On a card, the payment planned each month.';
COMMENT ON COLUMN public.loan_terms.balloon_amount IS 'Amount still owed after the last regular installment (0 when there is none).';

-- 2. Cross-row rules ---------------------------------------------------------

CREATE OR REPLACE FUNCTION public.balance_items_validate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  ref_kind text;
  ref_type text;
BEGIN
  IF NEW.secured_by_item_id IS NOT NULL THEN
    SELECT kind INTO ref_kind FROM balance_items WHERE id = NEW.secured_by_item_id;
    IF NEW.kind <> 'liability' OR ref_kind IS DISTINCT FROM 'asset' THEN
      RAISE EXCEPTION USING ERRCODE = 'check_violation',
        MESSAGE = 'secured_by_item_id: solo un pasivo puede estar respaldado, y solo por un activo';
    END IF;
  END IF;

  IF NEW.type IN ('card_installment', 'card_extrafinancing') THEN
    SELECT type INTO ref_type FROM balance_items WHERE id = NEW.parent_item_id;
    IF NEW.parent_item_id IS NULL OR ref_type IS DISTINCT FROM 'credit_card' THEN
      RAISE EXCEPTION USING ERRCODE = 'check_violation',
        MESSAGE = 'parent_item_id: las cuotas y el extrafinanciamiento cuelgan de una tarjeta (credit_card)';
    END IF;
  ELSIF NEW.parent_item_id IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'check_violation',
      MESSAGE = 'parent_item_id: solo card_installment y card_extrafinancing tienen partida padre';
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.balance_items_validate() IS 'Rules that look at another row: secured_by points to an asset, card children hang from a credit_card.';

REVOKE ALL ON FUNCTION public.balance_items_validate() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS balance_items_validate ON public.balance_items;
CREATE TRIGGER balance_items_validate
  BEFORE INSERT OR UPDATE ON public.balance_items
  FOR EACH ROW EXECUTE FUNCTION public.balance_items_validate();

-- 3. updated_at triggers -----------------------------------------------------

DROP TRIGGER IF EXISTS update_balance_items_updated_at ON public.balance_items;
CREATE TRIGGER update_balance_items_updated_at
  BEFORE UPDATE ON public.balance_items
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS update_loan_terms_updated_at ON public.loan_terms;
CREATE TRIGGER update_loan_terms_updated_at
  BEFORE UPDATE ON public.loan_terms
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- 4. RLS: owner only, same pattern as the other finance tables --------------

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['balance_items', 'balance_snapshots', 'loan_terms'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS "Owner only" ON public.%I', t);
    EXECUTE format(
      'CREATE POLICY "Owner only" ON public.%I FOR ALL TO authenticated USING (public.is_owner()) WITH CHECK (public.is_owner())',
      t
    );
    EXECUTE format('REVOKE ALL ON public.%I FROM anon', t);
  END LOOP;
END $$;

REVOKE ALL ON SEQUENCE public.balance_items_id_seq, public.balance_snapshots_id_seq FROM anon;

-- 5. balance_latest(): last known balance of every item at a date -------------
-- An item counts at p_as_of when is_active and p_as_of falls between opened_on
-- (inclusive) and closed_on (exclusive). Its balance is the newest snapshot on or
-- before p_as_of; on the same day the source priority decides:
-- statement > online_banking > app_screenshot > calculated > estimate.
-- Items without a snapshot come back with null balance ("sin saldo").
-- STALE_DAYS = 35: an item with an older balance is flagged for an update.
-- SECURITY INVOKER: the web goes through RLS (owner only), service jobs use the service role.

CREATE OR REPLACE FUNCTION public.balance_latest(
  p_as_of date DEFAULT (now() AT TIME ZONE 'America/Panama')::date
)
RETURNS TABLE (
  item_id bigint,
  kind text,
  type text,
  name text,
  institution text,
  last4 text,
  parent_item_id bigint,
  secured_by_item_id bigint,
  liquidity text,
  counts_as_debt boolean,
  owner_scope text,
  sort_order int,
  as_of date,
  balance numeric,
  source text,
  installments_paid int,
  installments_total int,
  days_since_update int,
  is_estimate boolean,
  is_stale boolean
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT
    i.id,
    i.kind,
    i.type,
    i.name,
    i.institution,
    i.last4,
    i.parent_item_id,
    i.secured_by_item_id,
    i.liquidity,
    i.counts_as_debt,
    i.owner_scope,
    i.sort_order,
    s.as_of,
    s.balance,
    s.source,
    s.installments_paid,
    s.installments_total,
    (p_as_of - s.as_of)::int,
    s.source = 'estimate',
    (p_as_of - s.as_of) > 35  -- STALE_DAYS
  FROM balance_items i
  LEFT JOIN LATERAL (
    SELECT bs.as_of, bs.balance, bs.source, bs.installments_paid, bs.installments_total
    FROM balance_snapshots bs
    WHERE bs.item_id = i.id
      AND bs.as_of <= p_as_of
    ORDER BY
      bs.as_of DESC,
      array_position(ARRAY['statement', 'online_banking', 'app_screenshot', 'calculated', 'estimate'], bs.source)
    LIMIT 1
  ) s ON true
  WHERE i.is_active
    AND (i.opened_on IS NULL OR i.opened_on <= p_as_of)
    AND (i.closed_on IS NULL OR i.closed_on > p_as_of)
  ORDER BY i.kind, i.sort_order, i.name;
$$;

COMMENT ON FUNCTION public.balance_latest(date) IS 'Newest balance of every item counting at p_as_of, with its age. Base of the net worth table and of net_worth_by_month().';

REVOKE ALL ON FUNCTION public.balance_latest(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.balance_latest(date) TO authenticated, service_role;

-- 6. net_worth_by_month(): assets, debts and both net worth figures per month --
-- One row per month from p_from to p_to. The cutoff is the month's last day, or
-- p_to when it comes first. Each item uses its newest balance on or before the cutoff.
--   total net worth  = every asset - every debt (counts_as_debt)
--   liquid net worth = liquid assets - debt without an asset behind it (secured_by_item_id null)
-- Liabilities with counts_as_debt = false stay out of both and appear in non_debt_liabilities.
-- STALE_MONTH_DAYS = 45: stale_items counts balances older than that at the cutoff.
-- A month with no visible items still returns one row of zeros.

CREATE OR REPLACE FUNCTION public.net_worth_by_month(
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
  missing_items int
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
      count(*) FILTER (WHERE bl.item_id IS NOT NULL AND bl.balance IS NULL)::int AS missing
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
    s.missing
  FROM sums s
  ORDER BY s.m_start;
$$;

COMMENT ON FUNCTION public.net_worth_by_month(date, date) IS 'Monthly assets, debts, total and liquid net worth, with stale and missing item counts. Source of the Patrimonio chart and the Overview cards.';

REVOKE ALL ON FUNCTION public.net_worth_by_month(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.net_worth_by_month(date, date) TO authenticated, service_role;

COMMIT;
