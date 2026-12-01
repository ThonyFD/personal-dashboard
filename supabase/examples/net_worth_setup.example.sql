-- Example setup for net worth and loans. Copy it locally, put your own values in the copy,
-- and run the copy in the Supabase SQL editor (or through the Supabase connector) after
-- 20261130000001_net_worth_loans.sql. Never commit the filled-in copy: the repo is public.
--
-- Every name, number and date below is made up. Rules for the real values:
--   - Only aliases and the last 4 digits, never full account or loan numbers.
--   - Each balance is dated on the day it was read (as_of), with where it came from (source).
--   - A loan balance is the principal owed today, without future interest.
--   - A card balance excludes the principal still owed on its extrafinancing and its
--     installment purchases: those are their own items, hanging from the card.
--   - A card statement balance is a 'statement' snapshot dated on the statement day;
--     today's card balance is another snapshot with source 'online_banking'.
--   - payment_amount is the full installment the bank charges; fixed_monthly_fees is the
--     part of it that is fees and insurance.
--   - House and car values are estimates: source 'estimate'.
--   - A renewed loan is a new item with its own terms; close the old one with closed_on.
--   - Third-party accounts are not loaded at all.
-- Check the result with: SELECT name, status, theoretical_balance, deviation FROM public.loan_status();

DO $$
DECLARE
  savings_id bigint;
  pension_id bigint;
  house_id bigint;
  car_id bigint;
  mortgage_id bigint;
  auto_id bigint;
  card_id bigint;
  extra_id bigint;
  installments_id bigint;
  school_id bigint;
BEGIN
  -- Assets ---------------------------------------------------------------------
  INSERT INTO public.balance_items (kind, type, name, institution, last4, liquidity, sort_order)
  VALUES ('asset', 'savings', 'Ahorro ejemplo', 'Banco Ejemplo', '1111', 'liquid', 10)
  RETURNING id INTO savings_id;

  INSERT INTO public.balance_items (kind, type, name, institution, liquidity, sort_order)
  VALUES ('asset', 'pension', 'Fondo de jubilación ejemplo', 'Administradora Ejemplo', 'retirement', 20)
  RETURNING id INTO pension_id;

  INSERT INTO public.balance_items (kind, type, name, liquidity, sort_order, notes)
  VALUES ('asset', 'property', 'Casa ejemplo', 'illiquid', 30, 'Valor de avalúo, revisar cada 6 meses')
  RETURNING id INTO house_id;

  INSERT INTO public.balance_items (kind, type, name, liquidity, sort_order)
  VALUES ('asset', 'vehicle', 'Auto ejemplo', 'illiquid', 40)
  RETURNING id INTO car_id;

  INSERT INTO public.balance_snapshots (item_id, as_of, balance, source) VALUES
    (savings_id, '2030-01-31',   2500.00, 'online_banking'),
    (pension_id, '2030-01-31',  18000.00, 'statement'),
    (house_id,   '2030-01-31', 120000.00, 'estimate'),
    (car_id,     '2030-01-31',  14000.00, 'estimate');

  -- Loans backed by an asset: they subtract only inside total net worth -----------
  INSERT INTO public.balance_items (kind, type, name, institution, last4, secured_by_item_id, sort_order)
  VALUES ('liability', 'mortgage', 'Hipoteca ejemplo', 'Banco Ejemplo', '2222', house_id, 10)
  RETURNING id INTO mortgage_id;

  INSERT INTO public.loan_terms (item_id, original_amount, annual_rate, rate_basis, term_months,
    payment_amount, fixed_monthly_fees, payment_day, first_payment_on, verified_on)
  VALUES (mortgage_id, 100000.00, 6.0000, 'nominal', 300, 674.30, 30.00, 5, '2025-02-05', '2030-01-31');

  INSERT INTO public.balance_snapshots (item_id, as_of, balance, source, installments_paid, installments_total)
  VALUES (mortgage_id, '2030-01-31', 89000.00, 'online_banking', 60, 300);

  INSERT INTO public.balance_items (kind, type, name, institution, last4, secured_by_item_id, sort_order)
  VALUES ('liability', 'auto_loan', 'Préstamo auto ejemplo', 'Banco Ejemplo', '3333', car_id, 20)
  RETURNING id INTO auto_id;

  INSERT INTO public.loan_terms (item_id, original_amount, annual_rate, rate_basis, term_months,
    payment_amount, payment_day, first_payment_on, verified_on)
  VALUES (auto_id, 20000.00, 8.0000, 'nominal', 72, 350.66, 15, '2028-03-15', '2030-01-31');

  INSERT INTO public.balance_snapshots (item_id, as_of, balance, source, installments_paid, installments_total)
  VALUES (auto_id, '2030-01-31', 13500.00, 'online_banking', 23, 72);

  -- Credit card and what hangs from it: no asset behind, they count in liquid net worth
  INSERT INTO public.balance_items (kind, type, name, institution, last4, sort_order)
  VALUES ('liability', 'credit_card', 'TDC ejemplo', 'Banco Ejemplo', '4444', 30)
  RETURNING id INTO card_id;

  -- payment_amount on a card is the payment planned each month.
  INSERT INTO public.loan_terms (item_id, annual_rate, rate_basis, payment_amount, payment_day,
    statement_day, due_days_after_statement, min_payment_pct, verified_on)
  VALUES (card_id, 42.0000, 'revolving_monthly', 300.00, 20, 28, 22, 3.00, '2030-01-31');

  INSERT INTO public.balance_snapshots (item_id, as_of, balance, source) VALUES
    (card_id, '2029-12-28', 1800.00, 'statement'),
    (card_id, '2030-01-28', 1650.00, 'statement'),
    (card_id, '2030-01-31', 1700.00, 'online_banking');

  INSERT INTO public.balance_items (kind, type, name, institution, parent_item_id, sort_order)
  VALUES ('liability', 'card_extrafinancing', 'Extrafinanciamiento ejemplo', 'Banco Ejemplo', card_id, 31)
  RETURNING id INTO extra_id;

  INSERT INTO public.loan_terms (item_id, original_amount, annual_rate, rate_basis, term_months,
    payment_amount, fixed_monthly_fees, payment_day, first_payment_on, verified_on)
  VALUES (extra_id, 5000.00, 18.0000, 'nominal', 60, 131.97, 5.00, 20, '2029-03-20', '2030-01-31');

  INSERT INTO public.balance_snapshots (item_id, as_of, balance, source, installments_paid, installments_total)
  VALUES (extra_id, '2030-01-31', 4520.00, 'statement', 11, 60);

  INSERT INTO public.balance_items (kind, type, name, institution, parent_item_id, sort_order)
  VALUES ('liability', 'card_installment', 'Compra en cuotas 0 % ejemplo', 'Banco Ejemplo', card_id, 32)
  RETURNING id INTO installments_id;

  INSERT INTO public.loan_terms (item_id, original_amount, annual_rate, rate_basis, term_months,
    payment_amount, payment_day, first_payment_on, verified_on)
  VALUES (installments_id, 600.00, 0, 'nominal', 12, 50.00, 20, '2029-08-20', '2030-01-31');

  INSERT INTO public.balance_snapshots (item_id, as_of, balance, source, installments_paid, installments_total)
  VALUES (installments_id, '2030-01-31', 300.00, 'statement', 6, 12);

  -- No cost and no debt: shown apart, out of every total ------------------------
  INSERT INTO public.balance_items (kind, type, name, counts_as_debt, sort_order)
  VALUES ('liability', 'school_plan', 'Plan colegio ejemplo', false, 50)
  RETURNING id INTO school_id;

  INSERT INTO public.loan_terms (item_id, original_amount, annual_rate, rate_basis, term_months,
    payment_amount, payment_day, first_payment_on, verified_on)
  VALUES (school_id, 2000.00, 0, 'nominal', 10, 200.00, 5, '2029-09-05', '2030-01-31');

  INSERT INTO public.balance_snapshots (item_id, as_of, balance, source, installments_paid, installments_total)
  VALUES (school_id, '2030-01-31', 1200.00, 'online_banking', 4, 10);
END $$;
