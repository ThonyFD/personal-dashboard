# Net Worth and Loans, Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the data model, the SQL math and the "Préstamos" page (plus two Overview cards) so every debt shows its real balance against its amortization schedule.

**Architecture:** One migration adds three owner-only tables (`balance_items`, `balance_snapshots`, `loan_terms`) and four `SECURITY INVOKER` functions (`balance_latest`, `net_worth_by_month`, `loan_status`, `loan_schedule`) that are the single source of every number. `packages/supabase-queries` wraps the functions with typed mappers; the web reads them through an api client, renders `/finance/loans` and adds two cards to Overview. SQL is developed test-first against a throwaway local Postgres with Supabase stand-ins.

**Tech Stack:** Supabase Postgres 15 (local sandbox on Homebrew Postgres 17), TypeScript, vitest, React + Vite + TanStack Query + Recharts.

**Spec:** `docs/superpowers/specs/2026-11-30-net-worth-loans-design.md` (phase 1 only; phases 2 and 3 get their own plans).

## Global Constraints

- The repo is public: no real balances, account numbers, names of real loans or real dates in any committed file. Tests and the example template use made-up values only.
- Never use the em dash character in code, comments, SQL, docs, UI copy or commit messages.
- SQL must run on Postgres 15 (Supabase). Do not use features added in 16 or 17.
- Every function: `STABLE` (helpers `IMMUTABLE`), `SECURITY INVOKER`, `SET search_path = public`, then `REVOKE ALL ON FUNCTION ... FROM PUBLIC, anon;` and `GRANT EXECUTE ON FUNCTION ... TO authenticated, service_role;`. Date parameters default to `(now() AT TIME ZONE 'America/Panama')::date`.
- RLS on every new table: the "Owner only" loop from `supabase/migrations/20261123000002_budgets.sql` (policy `FOR ALL TO authenticated USING (public.is_owner()) WITH CHECK (public.is_owner())`, `REVOKE ALL ... FROM anon` on tables and sequences).
- Thresholds, each a commented constant in one place: stale item 35 days (`balance_latest.is_stale`), stale month 45 days (`net_worth_by_month.stale_items`), deviation alert `deviation > 100 OR deviation_pct > 2` (and the mirror for `ahead`).
- Snapshot source priority on the same `as_of`: `statement` > `online_banking` > `app_screenshot` > `calculated` > `estimate`.
- An item counts at date `d` when `is_active AND (opened_on IS NULL OR opened_on <= d) AND (closed_on IS NULL OR closed_on > d)`. `is_active = false` means "entered by mistake, ignore everywhere"; closing an account uses `closed_on`.
- UI copy is Spanish. Colors only through the Brand Book tokens (`var(--c-*)`), no hard-coded colors.
- Work on branch `feat/net-worth-loans`; the PR targets `development`.
- Every commit message ends with these two lines:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01Tf5ZaoLEB7kgovga734dud
  ```

## Review Focus

1. A Postgres `NULL` numeric mapped with `Number()` becomes `0`: an item "sin saldo" would show `$0.00` and a fake "En curva". Mappers keep `null` (test in Task 5).
2. Overview must keep working when `net_worth_by_month` fails (migration not yet applied, network) or nothing is loaded: the two cards disappear, the rest renders (helper test in Task 6, `isError` branch in Task 8).
3. Payment day 29, 30 or 31 in a shorter month: due dates clamp to the month's last day, both for counting paid installments and for the next payment (the `feb` cases in Task 3).
4. A paid-off loan (balance 0): no division by zero, `effective_monthly_pct` null, 0 installments left, no end date, no next payment (the `paid` case in Task 3).
5. Snapshot dated before the first payment, or installments counted past the term: `k` clamps to `[0, term_months]` (the `early` and `paid` cases in Task 3). Related: a payment rounded to cents must not add a phantom installment (`ceil(round(n_rest, 2))`, the `nom` case).

---

### Task 1: Local SQL sandbox, tables, validation trigger and RLS

**Files:**
- Create: `supabase/checks/sandbox/run.sh`
- Create: `supabase/checks/sandbox/stubs.sql`
- Create: `supabase/migrations/20261130000001_net_worth_loans.sql`
- Create: `supabase/checks/net_worth_check.sql`
- Modify: `docs/superpowers/specs/2026-11-30-net-worth-loans-design.md` (status line only: "Estado: diseño aprobado por el dueño el 2026-11-30.")

**Interfaces:**
- Produces: `supabase/checks/sandbox/run.sh [setup.sql ...] -- [check.sql ...]`. Creates a temp cluster with `initdb -U postgres -A trust`, starts it on port 54329 with its Unix socket inside the temp dir, applies `stubs.sql`, then `supabase/migrations/20261102000001_app_owner.sql`, then inserts the fake owner into `public.app_owner`, then each setup file with `psql -v ON_ERROR_STOP=1`. Each check file runs in its own `psql` session without `ON_ERROR_STOP`; a check passes when its output contains `CHECK RESULTS:` and no `=false`. Prints `PASS <file>` or `FAIL <file>: <psql output>`, stops the cluster, deletes the temp dir (also on error, via `trap`), exits 1 if any setup or check failed.
- Produces: tables `public.balance_items`, `public.balance_snapshots`, `public.loan_terms` exactly as below; trigger function `public.balance_items_validate()`.

- [ ] **Step 1: Write `supabase/checks/sandbox/stubs.sql`**

```sql
-- Minimal Supabase stand-ins so migrations and checks run on a throwaway local Postgres.
-- Used only by supabase/checks/sandbox/run.sh. Never run against Supabase.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;

CREATE SCHEMA auth;
CREATE TABLE auth.users (id uuid PRIMARY KEY, aud text, role text, email text);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT (nullif(current_setting('request.jwt.claims', true), '')::json ->> 'sub')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated, service_role;

-- Supabase grants these by default on objects postgres creates in public.
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;

CREATE FUNCTION public.update_updated_at_column() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END $$;

INSERT INTO auth.users (id, aud, role, email)
VALUES ('00000000-0000-0000-0000-0000000000aa', 'authenticated', 'authenticated', 'owner@example.invalid');
```

`run.sh` inserts `('00000000-0000-0000-0000-0000000000aa')` into `public.app_owner` right after applying the app_owner migration.

- [ ] **Step 2: Write `supabase/checks/sandbox/run.sh`** (executable, `set -euo pipefail`, behavior as in Interfaces). Smoke test: `supabase/checks/sandbox/run.sh --` prints nothing and exits 0.

- [ ] **Step 3: Write the failing check `supabase/checks/net_worth_check.sql`**

Header comment in the style of `supabase/checks/budget_status_check.sql`: not a migration; run after `20261130000001_net_worth_loans.sql` in the SQL editor, with `supabase db query --linked -f`, or with `supabase/checks/sandbox/run.sh`; one `DO` block that always ends in an exception so everything rolls back; test data in 2099, every test item named `zz ...`; totals compared before and after inserting the test items because `net_worth_by_month()` sums real items too; results `NET WORTH CHECK RESULTS: name=true ...`, every check must say true.

```sql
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
```

- [ ] **Step 4: Run it and confirm it fails**

Run: `supabase/checks/sandbox/run.sh -- supabase/checks/net_worth_check.sql`
Expected: `FAIL net_worth_check.sql: ... relation "public.balance_items" does not exist`, exit 1.

- [ ] **Step 5: Write the tables part of `supabase/migrations/20261130000001_net_worth_loans.sql`**

Header comment like the budgets migration (needs `public.is_owner()` and `update_updated_at_column()`; one transaction; real values are loaded by hand, never here). `BEGIN; ... COMMIT;`. Add `COMMENT ON` for each table and for the non-obvious columns (`balance` is principal owed, `annual_rate` is a percentage, `payment_amount` includes `fixed_monthly_fees`, `is_active` vs `closed_on`).

`balance_items`:
- `id bigserial PRIMARY KEY`
- `kind text NOT NULL CHECK (kind IN ('asset', 'liability'))`
- `type text NOT NULL` with a CHECK: `(kind = 'asset' AND type IN ('cash', 'savings', 'pension', 'investment', 'property', 'vehicle', 'other')) OR (kind = 'liability' AND type IN ('mortgage', 'auto_loan', 'personal_loan', 'credit_card', 'card_installment', 'card_extrafinancing', 'school_plan', 'other'))`
- `name text NOT NULL`, `institution text`, `last4 text CHECK (last4 ~ '^[0-9]{4}$')`
- `parent_item_id bigint REFERENCES public.balance_items(id)`, `secured_by_item_id bigint REFERENCES public.balance_items(id)`
- `liquidity text CHECK (liquidity IN ('liquid', 'retirement', 'illiquid'))` and `CHECK ((kind = 'asset') = (liquidity IS NOT NULL))`
- `counts_as_debt boolean NOT NULL DEFAULT true`, `owner_scope text NOT NULL DEFAULT 'own' CHECK (owner_scope IN ('own', 'household'))`
- `is_active boolean NOT NULL DEFAULT true`, `opened_on date`, `closed_on date`, `CHECK (closed_on IS NULL OR opened_on IS NULL OR closed_on >= opened_on)`
- `notes text`, `sort_order int NOT NULL DEFAULT 0`, `created_at timestamptz NOT NULL DEFAULT now()`, `updated_at timestamptz NOT NULL DEFAULT now()`

`balance_snapshots`:
- `id bigserial PRIMARY KEY`, `item_id bigint NOT NULL REFERENCES public.balance_items(id) ON DELETE CASCADE`, `as_of date NOT NULL`
- `balance numeric(14,2) NOT NULL CHECK (balance >= 0)`
- `source text NOT NULL CHECK (source IN ('online_banking', 'statement', 'app_screenshot', 'calculated', 'estimate'))`
- `installments_paid int CHECK (installments_paid >= 0)`, `installments_total int CHECK (installments_total > 0)`, `notes text`, `created_at timestamptz NOT NULL DEFAULT now()`
- `UNIQUE (item_id, as_of, source)`

`loan_terms`:
- `item_id bigint PRIMARY KEY REFERENCES public.balance_items(id) ON DELETE CASCADE`
- `original_amount numeric(14,2) CHECK (original_amount > 0)`, `annual_rate numeric(7,4) NOT NULL CHECK (annual_rate >= 0)`
- `rate_basis text NOT NULL CHECK (rate_basis IN ('nominal', 'flat', 'revolving_monthly'))`
- `term_months int CHECK (term_months > 0)`, `payment_amount numeric(14,2) CHECK (payment_amount > 0)`, `payment_day int CHECK (payment_day BETWEEN 1 AND 31)`, `first_payment_on date`
- `fixed_monthly_fees numeric(12,2) NOT NULL DEFAULT 0 CHECK (fixed_monthly_fees >= 0)`, `CHECK (payment_amount IS NULL OR payment_amount > fixed_monthly_fees)`
- `min_payment_pct numeric(5,2) CHECK (min_payment_pct >= 0)`, `statement_day int CHECK (statement_day BETWEEN 1 AND 31)`, `due_days_after_statement int CHECK (due_days_after_statement >= 0)`
- `balloon_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (balloon_amount >= 0)`
- `prepayment_terms text`, `verified_on date`, `notes text`, `created_at`, `updated_at` (as above)
- `CHECK (rate_basis = 'revolving_monthly' OR (original_amount IS NOT NULL AND term_months IS NOT NULL AND payment_amount IS NOT NULL AND payment_day IS NOT NULL AND first_payment_on IS NOT NULL))`

Then: `public.balance_items_validate()` (plpgsql) as a `BEFORE INSERT OR UPDATE` trigger on `balance_items`. It raises `USING ERRCODE = 'check_violation'` with a Spanish message when: `secured_by_item_id` is set and either `NEW.kind <> 'liability'` or the referenced row is not an asset; `NEW.type` is `card_installment` or `card_extrafinancing` and `parent_item_id` is null or the parent is not a `credit_card`; `parent_item_id` is set on any other type. `update_updated_at_column()` triggers on `balance_items` and `loan_terms`. The RLS loop over the three tables and `REVOKE ALL ON SEQUENCE public.balance_items_id_seq, public.balance_snapshots_id_seq FROM anon;`.

- [ ] **Step 6: Run the check and confirm it passes**

Run: `supabase/checks/sandbox/run.sh supabase/migrations/20261130000001_net_worth_loans.sql -- supabase/checks/net_worth_check.sql`
Expected: `PASS net_worth_check.sql`, exit 0.

- [ ] **Step 7: Commit** (also the spec status line)

```bash
git add supabase/checks/sandbox supabase/migrations/20261130000001_net_worth_loans.sql supabase/checks/net_worth_check.sql docs/superpowers/specs/2026-11-30-net-worth-loans-design.md
git commit  # "feat(db): balance items, snapshots and loan terms with a local SQL sandbox"
```

---

### Task 2: `balance_latest()` and `net_worth_by_month()`

**Files:**
- Modify: `supabase/migrations/20261130000001_net_worth_loans.sql` (append before `COMMIT`)
- Modify: `supabase/checks/net_worth_check.sql`

**Interfaces:**
- Consumes: Task 1 tables.
- Produces:
  - `public.balance_latest(p_as_of date DEFAULT <today Panama>) RETURNS TABLE (item_id bigint, kind text, type text, name text, institution text, last4 text, parent_item_id bigint, secured_by_item_id bigint, liquidity text, counts_as_debt boolean, owner_scope text, sort_order int, as_of date, balance numeric, source text, installments_paid int, installments_total int, days_since_update int, is_estimate boolean, is_stale boolean)`
  - `public.net_worth_by_month(p_from date, p_to date DEFAULT <today Panama>) RETURNS TABLE (month_start date, cutoff date, liquid_assets numeric, retirement_assets numeric, illiquid_assets numeric, total_assets numeric, debt_total numeric, secured_debt numeric, unsecured_debt numeric, non_debt_liabilities numeric, net_worth_total numeric, net_worth_liquid numeric, has_estimates boolean, stale_items int, missing_items int)`

- [ ] **Step 1: Add the failing assertions to `net_worth_check.sql`**

Declare `b_oct record; b_nov record; b_mid record; a_oct record; a_nov record; a_mid record; r record;`. Before the first insert:

```sql
  SELECT * INTO b_oct FROM public.net_worth_by_month('2099-10-01', '2099-11-30') WHERE month_start = '2099-10-01';
  SELECT * INTO b_nov FROM public.net_worth_by_month('2099-10-01', '2099-11-30') WHERE month_start = '2099-11-01';
  SELECT * INTO b_mid FROM public.net_worth_by_month('2099-11-01', '2099-11-20');
```

After the snapshots (before the RLS phases):

```sql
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
  results := results || format(' nov_has_estimates=%s', a_nov.has_estimates);
  results := results || format(' mid_liquid=%s', a_mid.liquid_assets - b_mid.liquid_assets = 5000);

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
```

Inside the authenticated phase, after the owner line:

```sql
    results := results || format(' owner_latest=%s', (SELECT count(*) FROM public.balance_latest('2099-11-30') WHERE item_id = cash_id) = 1);
```

and after the other-user lines:

```sql
    results := results || format(' other_latest_empty=%s', (SELECT count(*) FROM public.balance_latest('2099-11-30')) = 0);
    results := results || format(' other_net_worth_zero=%s', (SELECT total_assets = 0 AND debt_total = 0 AND missing_items = 0
      FROM public.net_worth_by_month('2099-11-01', '2099-11-30')));
```

- [ ] **Step 2: Run and confirm it fails**

Run: `supabase/checks/sandbox/run.sh supabase/migrations/20261130000001_net_worth_loans.sql -- supabase/checks/net_worth_check.sql`
Expected: `FAIL ... function public.net_worth_by_month(unknown, unknown) does not exist`.

- [ ] **Step 3: Implement both functions in the migration**

`balance_latest`: `LANGUAGE sql`. Items counting at `p_as_of` (Global Constraints), `LEFT JOIN LATERAL` the single best snapshot with `as_of <= p_as_of`, ordered by `as_of DESC` then source priority. `days_since_update = p_as_of - as_of`, `is_estimate = source = 'estimate'`, `is_stale = days_since_update > 35`; snapshot columns null when there is none. Order by `kind, sort_order, name`.

`net_worth_by_month`: `LANGUAGE sql`. Months from `generate_series(date_trunc('month', p_from), date_trunc('month', p_to), interval '1 month')`; `cutoff = least((month_start + interval '1 month' - interval '1 day')::date, p_to)`; `LEFT JOIN LATERAL public.balance_latest(cutoff) ON true` so a month with no visible items still returns one row of zeros. Sums with `FILTER` and `coalesce(..., 0)`:
- assets by `liquidity`; `total_assets` = all assets;
- `debt_total` = liabilities with `counts_as_debt`; `secured_debt` / `unsecured_debt` split that by `secured_by_item_id IS NOT NULL`; `non_debt_liabilities` = liabilities without `counts_as_debt`;
- `net_worth_total = total_assets - debt_total`, `net_worth_liquid = liquid_assets - unsecured_debt`;
- `has_estimates = coalesce(bool_or(is_estimate), false)`, `stale_items` = rows with a balance and `days_since_update > 45`, `missing_items` = rows with an `item_id` and a null balance (the null-extended row of an empty month must not count, or `other_net_worth_zero` fails).
- `ORDER BY month_start` (the web takes the last row as the current month).

Comments, `REVOKE`/`GRANT` per Global Constraints.

- [ ] **Step 4: Run and confirm it passes**

Run: same as Step 2. Expected: `PASS net_worth_check.sql`.

- [ ] **Step 5: Commit** (`feat(db): balance_latest and net_worth_by_month`)

---

### Task 3: `loan_status()` and `loan_schedule()`

**Files:**
- Modify: `supabase/migrations/20261130000001_net_worth_loans.sql` (append before `COMMIT`)
- Create: `supabase/checks/loan_status_check.sql`

**Interfaces:**
- Consumes: Task 1 tables, Task 2 `balance_latest`.
- Produces:
  - `public.loan_due_date(p_first date, p_day int, p_index int) RETURNS date IMMUTABLE`: due date of installment `p_index` (1-based). Index 1 is `p_first`; index i is day `least(p_day, last day of month)` in the month of `p_first` plus `i - 1` months.
  - `public.loan_theoretical_balance(p_basis text, p_amount numeric, p_annual_rate numeric, p_term int, p_payment_pi numeric, p_balloon numeric, p_k int) RETURNS numeric IMMUTABLE`: balance after `k` installments, `k` clamped to `[0, p_term]`, rounded to cents and never below 0. `nominal`: `P(1+r)^k - A((1+r)^k - 1)/r`, or `P - A·k` when `r = 0`. `flat`: `P(1 - k/n)`. `revolving_monthly`: null.
  - `public.loan_status(p_as_of date DEFAULT <today Panama>) RETURNS TABLE (item_id bigint, name text, type text, institution text, last4 text, counts_as_debt boolean, parent_item_id bigint, secured_by_item_id bigint, sort_order int, as_of date, balance numeric, source text, rate_basis text, annual_rate numeric, original_amount numeric, term_months int, payment_amount numeric, fixed_monthly_fees numeric, payment_day int, verified_on date, installments_paid int, theoretical_balance numeric, deviation numeric, deviation_pct numeric, remaining_installments int, estimated_end_date date, next_payment_date date, remaining_interest numeric, remaining_fees numeric, effective_monthly_pct numeric, last_statement_balance numeric, prev_statement_balance numeric, statement_change numeric, status text)`
  - `public.loan_schedule(p_item_id bigint) RETURNS TABLE (installment int, due_date date, theoretical_balance numeric)`: one row per installment `1..term_months` for `nominal` and `flat`; no rows for anything else.
  - `status` values: `no_snapshot`, `no_terms`, `never_ends`, `revolving`, `above_schedule`, `ahead`, `on_track` (first match wins, in that order).

- [ ] **Step 1: Write the failing check `supabase/checks/loan_status_check.sql`**

Header comment as in Task 1 (results `LOAN STATUS CHECK RESULTS: ...`). Expected values were computed by hand; the comment lists each scenario in one line.

```sql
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
  paid bigint; feb bigint; early bigint; closed bigint;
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
```

- [ ] **Step 2: Run and confirm it fails**

Run: `supabase/checks/sandbox/run.sh supabase/migrations/20261130000001_net_worth_loans.sql -- supabase/checks/loan_status_check.sql`
Expected: `FAIL ... function public.loan_status(unknown) does not exist`.

- [ ] **Step 3: Implement the two helpers, `loan_status` and `loan_schedule` in the migration**

`LANGUAGE sql` with CTEs. Definitions (spec, section "Cálculos en SQL"; `r = annual_rate / 100 / 12`, `A = payment_amount - fixed_monthly_fees`, `F = fixed_monthly_fees`, `FV = balloon_amount`, `B` = latest balance from `balance_latest(p_as_of)`):
- Rows: every liability that counts at `p_as_of`, terms `LEFT JOIN`ed.
- `k`: the snapshot's `installments_paid` if set, else the number of `loan_due_date(first, day, i)` for `i` in `1..term_months` that are `<=` the snapshot's `as_of`. Clamped to `[0, term_months]`.
- `theoretical_balance = loan_theoretical_balance(...)` with `k`; `deviation = round(B - theoretical, 2)`; `deviation_pct = round(deviation / nullif(theoretical, 0) * 100, 2)`.
- `n_rest` (unrounded): `nominal` and `revolving_monthly` with `payment_amount` set: `ln((A - FV·r) / (A - B·r)) / ln(1 + r)`, or `(B - FV) / A` when `r = 0`, floored at 0; null when `r > 0 AND A <= B·r`. `flat`: `n - k`. Otherwise null.
- `remaining_installments = ceil(round(n_rest, 2))::int`.
- `remaining_interest = round(A·n_rest + FV - B, 2)` for `nominal`/`revolving_monthly`, `round(P·annual_rate/1200·(n - k), 2)` for `flat`. `remaining_fees = round(F·remaining_installments, 2)`.
- `effective_monthly_pct = round((B·r + F) / B · 100, 4)` (`flat`: `(P·annual_rate/1200 + F) / B · 100`); null when `B` is null or 0.
- `next_payment_date`: `nominal`/`flat`: earliest `loan_due_date(first, day, i)` for `i` in `1..term_months` that is `>= p_as_of`, null when none. `revolving_monthly`: the next date `>= p_as_of` on `payment_day` (clamped), null when `payment_day` is null. Computed even without a snapshot.
- `estimated_end_date`: null when `remaining_installments` is null or 0; else the first due date strictly after the snapshot's `as_of` (and on or after `first_payment_on` when it is set; it may run past the original term) plus `remaining_installments - 1` months, on `payment_day` clamped.
- Statements: `last_statement_balance` and `prev_statement_balance` are the two latest `source = 'statement'` snapshots `<= p_as_of`; `statement_change = last - prev`.
- `status`: no snapshot `no_snapshot`; no terms `no_terms`; `r > 0 AND payment_amount IS NOT NULL AND A <= B·r` `never_ends`; `revolving_monthly` `revolving`; `deviation > 100 OR deviation_pct > 2` `above_schedule`; `deviation < -100 OR deviation_pct < -2` `ahead`; else `on_track`.
- `loan_schedule(p_item_id)`: reads the item's `loan_terms` (so RLS applies), `generate_series(1, term_months)` with `loan_due_date` and `loan_theoretical_balance`.

Order `loan_status` by `counts_as_debt DESC, sort_order, name`. `REVOKE`/`GRANT` on all four functions per Global Constraints, comments on each.

- [ ] **Step 4: Run both checks and confirm they pass**

Run: `supabase/checks/sandbox/run.sh supabase/migrations/20261130000001_net_worth_loans.sql -- supabase/checks/net_worth_check.sql supabase/checks/loan_status_check.sql`
Expected: `PASS net_worth_check.sql` and `PASS loan_status_check.sql`.

- [ ] **Step 5: Commit** (`feat(db): loan_status and loan_schedule`)

---

### Task 4: Setup template and production RLS check coverage

**Files:**
- Create: `supabase/examples/net_worth_setup.example.sql`
- Modify: `supabase/checks/multi_user_rls_check.sql`

**Interfaces:**
- Consumes: the full migration from Tasks 1 to 3.

- [ ] **Step 1: Write the template.** Header like `budgets_setup.example.sql` (copy it locally, put real values in the copy, run it in the SQL editor or through the Supabase connector; never commit the filled-in copy; balances as of the day they are read). Made-up example values only. It must show, with `RETURNING id` captured through a `DO` block or CTEs:
- one liquid account, one pension (`retirement`), a house and a car with `source = 'estimate'`;
- a mortgage `secured_by` the house and an auto loan `secured_by` the car, each with `nominal` `loan_terms`;
- a credit card with `revolving_monthly` terms, a `statement` snapshot on its statement date and an `online_banking` snapshot for today, plus a `card_extrafinancing` and a 0 % `card_installment` hanging from it;
- a `school_plan` with `counts_as_debt = false`;
- a comment that the card's balance excludes its children's principal, and that a renewed loan is a new item with the old one closed through `closed_on`.

- [ ] **Step 2: Prove the template runs and does not disturb the checks**

Run: `supabase/checks/sandbox/run.sh supabase/migrations/20261130000001_net_worth_loans.sql supabase/examples/net_worth_setup.example.sql -- supabase/checks/net_worth_check.sql supabase/checks/loan_status_check.sql`
Expected: both `PASS` (the checks compare deltas and filter by their own ids, so pre-existing items must not matter).

- [ ] **Step 3: Extend `multi_user_rls_check.sql`.** Add `'balance_items', 'balance_snapshots', 'loan_terms'` to both table arrays (the other-account finance array and the anon array), and inside the other-account block add `finance_rows := finance_rows + (SELECT count(*) FROM public.balance_latest()) + (SELECT count(*) FROM public.loan_status());` next to the existing `get_pending_payments_next_days` line. This check only runs against Supabase (Task 9).

- [ ] **Step 4: Commit** (`docs(db): net worth setup template and RLS check coverage`)

---

### Task 5: Shared queries in `packages/supabase-queries`

**Files:**
- Create: `packages/supabase-queries/src/net-worth.ts`
- Create: `packages/supabase-queries/src/net-worth.test.ts`
- Modify: `packages/supabase-queries/src/index.ts`

**Interfaces:**
- Consumes: the SQL functions (column names exactly as in Tasks 2 and 3).
- Produces (all exported from the package index):

```ts
export type SnapshotSource = 'online_banking' | 'statement' | 'app_screenshot' | 'calculated' | 'estimate';
export type RateBasis = 'nominal' | 'flat' | 'revolving_monthly';
export type LoanStatusCode = 'on_track' | 'above_schedule' | 'ahead' | 'never_ends' | 'revolving' | 'no_terms' | 'no_snapshot';

export interface NetWorthMonth {
  monthStart: string; cutoff: string;
  liquidAssets: number; retirementAssets: number; illiquidAssets: number; totalAssets: number;
  debtTotal: number; securedDebt: number; unsecuredDebt: number; nonDebtLiabilities: number;
  netWorthTotal: number; netWorthLiquid: number;
  hasEstimates: boolean; staleItems: number; missingItems: number;
}

export interface LoanStatus {
  itemId: number; name: string; type: string; institution: string | null; last4: string | null;
  countsAsDebt: boolean; parentItemId: number | null; securedByItemId: number | null; sortOrder: number;
  asOf: string | null; balance: number | null; source: SnapshotSource | null;
  rateBasis: RateBasis | null; annualRate: number | null; originalAmount: number | null; termMonths: number | null;
  paymentAmount: number | null; fixedMonthlyFees: number | null; paymentDay: number | null; verifiedOn: string | null;
  installmentsPaid: number | null; theoreticalBalance: number | null; deviation: number | null; deviationPct: number | null;
  remainingInstallments: number | null; estimatedEndDate: string | null; nextPaymentDate: string | null;
  remainingInterest: number | null; remainingFees: number | null; effectiveMonthlyPct: number | null;
  lastStatementBalance: number | null; prevStatementBalance: number | null; statementChange: number | null;
  status: LoanStatusCode;
}

export interface LoanScheduleRow { installment: number; dueDate: string; theoreticalBalance: number }

export interface BalanceSnapshot {
  id: number; itemId: number; asOf: string; balance: number; source: SnapshotSource;
  installmentsPaid: number | null; installmentsTotal: number | null; notes: string | null;
}

export function mapNetWorthMonthRow(r: any): NetWorthMonth;
export function mapLoanStatusRow(r: any): LoanStatus;
export async function fetchNetWorthByMonth(client: SupabaseClient, from: string, to?: string): Promise<NetWorthMonth[]>;
export async function fetchLoanStatus(client: SupabaseClient, asOf?: string): Promise<LoanStatus[]>;
export async function fetchLoanSchedule(client: SupabaseClient, itemId: number): Promise<LoanScheduleRow[]>;
export async function fetchBalanceHistory(client: SupabaseClient, itemId: number): Promise<BalanceSnapshot[]>;
```

- [ ] **Step 1: Write the failing tests** in `net-worth.test.ts`, with fake clients in the style of `budgets.test.ts`:
- `fetchLoanStatus` › `maps numeric strings and keeps nulls as null`: an rpc row with `balance: '7055.88'`, `deviation: null`, `effective_monthly_pct: '1.0000'`, `remaining_installments: 24`, `estimated_end_date: '2101-12-15'` maps to `balance: 7055.88`, `deviation: null`, `effectiveMonthlyPct: 1`, `remainingInstallments: 24`, `estimatedEndDate: '2101-12-15'`; and a `no_snapshot` row with every numeric null maps every numeric to `null` (not `0`).
- `fetchLoanStatus` › `passes the date` (`{ p_as_of: '2026-11-30' }`) and › `lets the database pick today` (`{}`).
- `fetchNetWorthByMonth` › `passes both dates` (`{ p_from: '2026-10-01', p_to: '2026-11-30' }`), › `omits p_to when not given` (`{ p_from: '2026-10-01' }`), and maps `'53700.00'` to `53700`, `stale_items: 1` to `staleItems: 1`, `has_estimates: true` to `hasEstimates: true`.
- `fetchLoanSchedule` › `passes the item id` (`rpc('loan_schedule', { p_item_id: 7 })`) and maps `theoretical_balance: '7055.88'` to `7055.88`.
- `fetchBalanceHistory` › `reads one item's snapshots oldest first`: records `from('balance_snapshots')`, `.eq('item_id', 7)`, `.order('as_of', { ascending: true })`, and maps `installments_paid: null` to `null`.
- Each fetcher › `throws the database error` (the `error` object is rethrown as is).

- [ ] **Step 2: Run and confirm they fail**

Run: `npx vitest run packages/supabase-queries/src/net-worth.test.ts`
Expected: FAIL, cannot resolve `./net-worth.js`.

- [ ] **Step 3: Implement `net-worth.ts`** with a private `numOrNull(v: unknown): number | null` (`v === null || v === undefined ? null : Number(v)`) used for every nullable numeric. rpc names `net_worth_by_month`, `loan_status`, `loan_schedule`; snapshot columns `id, item_id, as_of, balance, source, installments_paid, installments_total, notes`. Export the types and functions from `index.ts` in their own block, like the budgets block.

- [ ] **Step 4: Run and confirm they pass**

Run: `npx vitest run packages/supabase-queries/src/net-worth.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit** (`feat(queries): net worth and loan status reads`)

---

### Task 6: Web view helpers

**Files:**
- Create: `web/dashboard/src/lib/net-worth-view.ts`
- Create: `web/dashboard/src/lib/net-worth-view.test.ts`

**Interfaces:**
- Consumes: `LoanStatus`, `NetWorthMonth`, `formatUsd` from `@personal-dashboard/supabase-queries`.
- Produces:

```ts
export type BadgeTone = 'ok' | 'warn' | 'bad' | 'muted';
export function loanBadge(s: LoanStatus): { label: string; tone: BadgeTone };
export function loanProgress(s: LoanStatus): { paidPct: number | null; installments: string | null };
export function splitLoans(rows: LoanStatus[]): { debts: LoanStatus[]; noCost: LoanStatus[] };
export function overviewNetWorth(months: NetWorthMonth[] | undefined):
  { liquid: { value: number; change: number | null }; debt: { value: number; change: number | null } } | null;
```

- [ ] **Step 1: Write the failing tests** (`net-worth-view.test.ts`, a `loan(overrides)` factory with every field null and `status: 'on_track'`):
- `loanBadge`: `on_track` gives `{ label: 'En curva', tone: 'ok' }`; `above_schedule` with `deviation: 120` gives `{ label: 'Por encima +$120.00', tone: 'bad' }`; `ahead` with `deviation: -500` gives `{ label: 'Adelantado $500.00', tone: 'ok' }`; `never_ends` gives `{ label: 'La cuota no cubre el interés', tone: 'bad' }`; `revolving` with `statementChange: 100` gives `{ label: 'Subió $100.00 desde el corte anterior', tone: 'warn' }`, with `-50` gives `{ label: 'Bajó $50.00 desde el corte anterior', tone: 'ok' }`, with `0` gives `{ label: 'Igual que el corte anterior', tone: 'ok' }`, with `null` gives `{ label: 'Sin dos cortes para comparar', tone: 'muted' }`; `no_terms` gives `{ label: 'Faltan condiciones', tone: 'muted' }`; `no_snapshot` gives `{ label: 'Sin saldo', tone: 'muted' }`.
- `loanProgress`: `originalAmount 10000, balance 7055.88, installmentsPaid 12, termMonths 36` gives `{ paidPct: 29.4, installments: '12 / 36' }`; `balance 10500` with `originalAmount 10000` clamps to `paidPct: 0`; `balance null` gives `paidPct: null`; `termMonths null` gives `installments: null`.
- `splitLoans`: `countsAsDebt: false` rows go to `noCost`; each list sorted by `sortOrder`, then `name`.
- `overviewNetWorth`: `undefined` and `[]` give `null`; a single month with `totalAssets 0, debtTotal 0, nonDebtLiabilities 0, missingItems 0` gives `null` (nothing loaded); two months (October `netWorthLiquid 280, debtTotal 137600`, November `netWorthLiquid 700, debtTotal 136500`) give `{ liquid: { value: 700, change: 420 }, debt: { value: 136500, change: -1100 } }`; one month with data gives `change: null` on both.

- [ ] **Step 2: Run and confirm they fail**

Run: `npx vitest run web/dashboard/src/lib/net-worth-view.test.ts`
Expected: FAIL, cannot resolve `./net-worth-view`.

- [ ] **Step 3: Implement `net-worth-view.ts`.** `paidPct = round((original - balance) / original * 100, 1)` clamped to `[0, 100]`; amounts through `formatUsd` (`$1,234.56`).

- [ ] **Step 4: Run and confirm they pass**

Run: `npx vitest run web/dashboard/src/lib/net-worth-view.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit** (`feat(web): loan badge, progress and net worth card helpers`)

---

### Task 7: "Préstamos" page

**Files:**
- Create: `web/dashboard/src/api/net-worth-client.ts`
- Create: `web/dashboard/src/pages/Loans.tsx`
- Create: `web/dashboard/src/pages/Loans.css`
- Create: `web/dashboard/src/components/loans/LoanCard.tsx`
- Create: `web/dashboard/src/components/loans/LoanDetail.tsx`
- Modify: `web/dashboard/src/App.tsx` (import, `financeLinks`, routes)

**Interfaces:**
- Consumes: Task 5 fetchers (through the api client), Task 6 helpers.
- Produces: `net-worth-client.ts` exports `fetchLoanStatus(asOf?: string)`, `fetchLoanSchedule(itemId: number)`, `fetchBalanceHistory(itemId: number)`, `fetchNetWorthByMonth(from: string, to?: string)` bound to `../lib/supabase` (pattern of `budgets-client.ts`), and re-exports the types. `LoanCard` props `{ loan: LoanStatus; expanded: boolean; onToggle: () => void }`; `LoanDetail` props `{ loan: LoanStatus }`.

- [ ] **Step 1: Write `net-worth-client.ts`.**

- [ ] **Step 2: Write the page and components.**
- `Loans.tsx`: `useQuery({ queryKey: ['loan-status'], queryFn: () => fetchLoanStatus() })`, `splitLoans`, one `LoanCard` per debt, then a "Sin costo" section with the `noCost` cards; one expanded card at a time (state holds the `itemId`). Header: `<h1>Préstamos</h1>` and `<p>Saldo real contra la tabla de amortización de cada deuda.</p>`. Loading: `Cargando préstamos...`. Error: `No se pudieron cargar los préstamos. Si acabas de actualizar, confirma que la migración de patrimonio y préstamos ya se aplicó en Supabase.` Empty: `Aún no hay préstamos cargados. Se cargan por SQL con la plantilla supabase/examples/net_worth_setup.example.sql.`
- `LoanCard`: name with institution and `••last4`; balance with its `asOf` date; the `loanBadge`; for `nominal`/`flat` a progress bar from `loanProgress` with the installments text; `Tasa X % · costo efectivo Y % al mes`; `Cuota $A · próximo pago <fecha>`; `Fin estimado <mes año>` (or `Sin fecha estimada`); for `revolving` the last statement balance instead of the bar; for `no_terms` only balance, date and the badge. Dates formatted `es-PA`. The whole card is a button that calls `onToggle` and has `aria-expanded`.
- `LoanDetail` (rendered under the expanded card): `useQuery` for `['loan-schedule', itemId]` and `['balance-history', itemId]`. A Recharts chart with the schedule as a line (`dueDate`, `theoreticalBalance`) and the snapshots as dots (`asOf`, `balance`); revolving cards show only the dots. A terms table (`originalAmount`, `annualRate` and `rateBasis`, `termMonths`, `paymentAmount`, `fixedMonthlyFees`, `paymentDay`, `verifiedOn`) and the snapshot history (date, balance, source, installments).
- `Loans.css`: layout in the style of `Budgets.css`, tokens only, readable at phone width.

- [ ] **Step 3: Wire it in `App.tsx`.** `{ to: '/finance/loans', icon: '🏦', label: 'Préstamos' }` right after the Budgets entry; a protected `/finance/loans` route like `/finance/budgets`; `<Route path="/loans" element={<Navigate to="/finance/loans" replace />} />` with the other short routes.

- [ ] **Step 4: Verify types, tests and build**

Run: `npx vitest run packages/supabase-queries web/dashboard && npm run build:dashboard`
Expected: all tests PASS, `tsc` and `vite build` finish without errors.

- [ ] **Step 5: Commit** (`feat(web): Préstamos page with loan status cards and detail`)

---

### Task 8: Overview cards

**Files:**
- Modify: `web/dashboard/src/pages/Overview.tsx` (the `stats-grid` block near line 278)

**Interfaces:**
- Consumes: `fetchNetWorthByMonth` from `net-worth-client.ts`, `overviewNetWorth` from Task 6, `panamaDate` from `@personal-dashboard/supabase-queries`.

- [ ] **Step 1: Add the query.** `to = panamaDate(new Date())`, `from` = first day of the previous month of `to`; `useQuery({ queryKey: ['net-worth-months', from, to], queryFn: () => fetchNetWorthByMonth(from, to), retry: false })`. The Overview loading state must not wait for it.

- [ ] **Step 2: Render two `stat-card`s** after the existing four, only when the query succeeded and `overviewNetWorth(data)` is not null (on `isError` or `null`, render nothing): "Patrimonio líquido" with `formatUsd(liquid.value)` and "Deuda total" with `formatUsd(debt.value)`. Under each, when `change` is not null, `+$420.00 vs mes anterior` / `-$1,100.00 vs mes anterior`, colored good or bad (liquid up is good, debt down is good) with `var(--c-green)` and `var(--c-negative)`. A `Ver préstamos` link to `/finance/loans` under both (phase 2 points the liquid card to `/finance/net-worth`).

- [ ] **Step 3: Verify**

Run: `npx vitest run packages/supabase-queries web/dashboard && npm run build:dashboard`
Expected: PASS and a clean build.

- [ ] **Step 4: Commit** (`feat(web): net worth and debt cards on Overview`)

---

### Task 9: Apply to production, load real data, open the PR

Every step that touches production needs the owner's explicit OK first, in this conversation. Ask once, listing the commands.

- [ ] **Step 1: Apply the migration** (owner OK): `supabase db query --linked -f supabase/migrations/20261130000001_net_worth_loans.sql`. Expected: no error.

- [ ] **Step 2: Run the checks against production.** `supabase db query --linked -f supabase/checks/net_worth_check.sql`, then the same for `loan_status_check.sql` and `multi_user_rls_check.sql`. Expected: each ends with its `... CHECK RESULTS:` line and every entry says `true` (the RLS check also reads `ok`). Any `false` stops the task.

- [ ] **Step 3: Record the migration** (owner OK): `supabase migration repair --status applied 20261130000001`. Then update the memory file `phase0-rls-applied.md` with the date and migration.

- [ ] **Step 4: Initial load.** The owner loads the balances as of 2026-11-30 from their own copy of the template, or gives the values to Claude to run through the Supabase connector (`execute_sql`). No real value goes into any repo file, commit, PR body or Actions log. Afterwards `SELECT item_id, name, status FROM public.loan_status();` must show no `no_terms` for a debt that has a schedule, and the owner checks the numbers against their bank.

- [ ] **Step 5: Visual check.** The owner runs `npm run dev --workspace finance-agent-dashboard`, signs in, and looks at `/finance/loans` and Overview with the real data. Fix anything they flag in this branch.

- [ ] **Step 6: Open the PR** to `development` with `gh pr create --base development`. Body: what phase 1 adds, the checks that passed (names only), and the note that the migration is already applied in production. Ends with:
  ```
  🤖 Generated with [Claude Code](https://claude.com/claude-code)

  https://claude.ai/code/session_01Tf5ZaoLEB7kgovga734dud
  ```
