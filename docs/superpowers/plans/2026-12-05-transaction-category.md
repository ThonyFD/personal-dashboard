# Per-transaction category and seasonal budgets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let any transaction carry its own category (effective category = own, else merchant's) and let a budget be limited to some months, so a "Navidad" budget shows only in December.

**Architecture:** One migration adds `transactions.category_id` and `budgets.active_months`, and rewrites `v_transactions` and `budget_status()` around the effective category. Because the view's existing `category_*` columns become effective, web pages and Android that read them need no change. The shared queries package maps the new fields; the web adds a per-transaction selector and seasonal budget controls.

**Tech Stack:** Postgres (Supabase), TypeScript, vitest, React 18 + TanStack Query, Vite.

**Spec:** `docs/superpowers/specs/2026-12-05-transaction-category-design.md`

## Global Constraints

- Effective category SQL, everywhere: `CASE WHEN COALESCE(m.is_own_account, false) THEN NULL ELSE COALESCE(t.category_id, m.category_id) END`.
- `transactions.category_id bigint NULL REFERENCES categories(id) ON DELETE SET NULL`.
- `budgets.active_months smallint[] NULL`; NULL = all year; values 1..12; empty array rejected.
- `budget_status(date)` keeps its signature and output columns; `v_transactions` keeps every existing column in place and only appends `transaction_category_id`.
- `v_transactions` keeps `security_invoker = on`.
- UI copy is Spanish. No em dash characters anywhere (code, comments, copy, commits).
- Repo is public: no real amounts, merchant names or personal data in code, tests, SQL checks or commit messages. SQL checks use 2099 dates and `zz` names.
- Prod migration, prod data changes, PR and deploy happen only after the owner confirms (Task 6).

## Review Focus

1. Tagging a transaction whose merchant is an own account: it must stay out of every category and budget (DB ignores the tag; the selector is hidden). Pinned in Task 1 check and Task 3.
2. Clearing a tag ("Igual que el comercio") must write NULL, so the transaction follows its merchant again. Pinned in Task 2.
3. Changing a merchant's category after tagging must not move tagged transactions. Pinned in Task 1 check.
4. "Solo en..." with no month picked must not save (DB would reject an empty array). Pinned in Task 4.
5. A paused seasonal budget must show once, under "Pausados", never also under "Fuera de temporada"; a past December viewed in January must show the Navidad card. Pinned in Task 4.

---

### Task 1: Migration and SQL check

**Files:**
- Create: `supabase/migrations/20261205000001_transaction_category.sql`
- Create: `supabase/checks/transaction_category_check.sql`

**Interfaces:**
- Produces: column `transactions.category_id`; column `budgets.active_months`; `v_transactions` with effective `category_id/category_name/category_icon/category_color` and new last column `transaction_category_id`; `budget_status(p_as_of date)` honoring `active_months`.

- [ ] **Step 1: Write the check** `supabase/checks/transaction_category_check.sql`, same shape as `supabase/checks/budget_status_check.sql` (one DO block, results in `RAISE EXCEPTION 'TRANSACTION CATEGORY CHECK RESULTS:%'`, header explaining how to run it). Scenario, as of 2099-12-20:
  - categories `zz shop cat`, `zz navidad cat`; merchants `ZZ SHOP` (zz shop cat), `ZZ OWN` (no category, `is_own_account = true`).
  - PURCHASE 40.00 at ZZ SHOP on 2099-12-05, untagged; PURCHASE 30.00 at ZZ SHOP on 2099-12-06 tagged zz navidad cat; TRANSFER 500.00 at ZZ OWN on 2099-12-07 tagged zz navidad cat.
  - budgets: zz shop cat cap 100 all year; zz navidad cat cap 200 `active_months = '{12}'`.
  - Checks (each must be `t`):
    `shop_spent_is_40` (`budget_status('2099-12-20')`), `navidad_spent_is_30` (own-account tag ignored),
    `navidad_hidden_in_november` (no row for `budget_status('2099-11-20')`), `shop_shown_in_november`,
    `view_effective_category` (`v_transactions.category_id` of the tagged row = navidad, `transaction_category_id` = navidad, `merchant_category_id` = shop),
    `view_own_account_no_category` (own row `category_id IS NULL`),
    `merchant_change_keeps_tag` (move ZZ SHOP to zz navidad cat and back, tagged row still navidad and untagged row follows the merchant),
    `empty_months_rejected` (UPDATE to `'{}'` raises check_violation, caught in a nested BEGIN/EXCEPTION),
    `month_13_rejected` (same with `'{13}'`),
    `delete_category_clears_tag` (delete zz navidad cat; tagged row `category_id IS NULL`).

- [ ] **Step 2: Write the migration.** Header comment in the style of `20261204000001_late_fee_alerts.sql` (what, why, design path). One `BEGIN; ... COMMIT;`:
  - `ALTER TABLE public.transactions ADD COLUMN category_id bigint REFERENCES public.categories(id) ON DELETE SET NULL;` plus `CREATE INDEX transactions_category_id_idx ON public.transactions (category_id) WHERE category_id IS NOT NULL;` and a COMMENT ("Own category of this transaction. NULL: inherits the merchant's.").
  - `ALTER TABLE public.budgets ADD COLUMN active_months smallint[] CONSTRAINT budgets_active_months_valid CHECK (active_months IS NULL OR (cardinality(active_months) > 0 AND active_months <@ ARRAY[1,2,3,4,5,6,7,8,9,10,11,12]::smallint[]));` plus COMMENT.
  - `CREATE OR REPLACE VIEW public.v_transactions WITH (security_invoker = on) AS` the current prod definition (columns in the same order: id, txn_type, channel, amount, currency, merchant_name, txn_date, txn_timestamp, provider, card_last4, description, merchant_id, merchant_normalized_name, merchant_category_id, category_id, category_name, category_icon, category_color, email_sender, email_subject, email_received_at, merchant_is_own_account) with the categories join changed to `c.id = <effective category>` and `t.category_id AS transaction_category_id` appended last.
  - `CREATE OR REPLACE FUNCTION public.budget_status(...)`: copy the body from `20261123000002_budgets.sql`, then (a) in `spend`, group by the effective category instead of `m.category_id` (LEFT JOIN merchants so a merchant-less tagged row still counts; filter `effective IS NOT NULL`), (b) in the final WHERE add `AND (bu.active_months IS NULL OR extract(month FROM p_as_of)::smallint = ANY (bu.active_months))`. Keep `SECURITY INVOKER`, the REVOKE/GRANT lines and an updated COMMENT.

- [ ] **Step 3: Dry run against prod, rolled back (ask the owner first).** One `execute_sql` call with `BEGIN;` + migration body without its own BEGIN/COMMIT + the check DO block + `ROLLBACK;`.
  Expected: error `TRANSACTION CATEGORY CHECK RESULTS:` with every name `=t`. Then `select count(*) from information_schema.columns where table_name='transactions' and column_name='category_id'` returns 0 (rolled back).

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20261205000001_transaction_category.sql supabase/checks/transaction_category_check.sql
git commit -m "feat(db): per-transaction category and seasonal budgets"
```

### Task 2: Shared queries

**Files:**
- Modify: `packages/supabase-queries/src/types.ts` (Transaction)
- Modify: `packages/supabase-queries/src/transactions.ts` (V_TXN_SELECT, mapTransactionRow, new setTransactionCategory)
- Modify: `packages/supabase-queries/src/budgets.ts` (Budget, BUDGET_COLUMNS, mapBudget, createBudget, updateBudget, fetchAlertTransaction)
- Modify: `packages/supabase-queries/src/index.ts` (export setTransactionCategory)
- Test: `packages/supabase-queries/src/transactions.test.ts`, `packages/supabase-queries/src/budgets.test.ts`, `packages/supabase-queries/src/merchants.test.ts`

**Interfaces:**
- Consumes: Task 1 columns.
- Produces:
  - `Transaction.categoryOverrideId: number | null` (from `transaction_category_id`). `merchant.categoryRef` is now the effective category (no code change, the view changed).
  - `setTransactionCategory(client: SupabaseClient, transactionId: number, categoryId: number | null): Promise<void>` updates `transactions.category_id`.
  - `Budget.activeMonths: number[] | null`; `createBudget(client, { categoryId, label, emoji, monthlyLimit, activeMonths?: number[] | null })`; `updateBudget` patch accepts `activeMonths`.
  - `fetchAlertTransaction` returns `categoryId` from the view's `category_id` (effective).

- [ ] **Step 1: Write the failing tests**
  - `transactions.test.ts`: `mapTransactionRow({... transaction_category_id: 9 }).categoryOverrideId === 9`; missing column maps to `null`. `setTransactionCategory(client, 5, 9)` calls `from('transactions').update({ category_id: 9 }).eq('id', 5)`; `setTransactionCategory(client, 5, null)` sends `{ category_id: null }`; an error from Supabase is thrown.
  - `budgets.test.ts`: `fetchBudgets` maps `active_months: [12]` to `activeMonths: [12]` and `null` to `null`; `createBudget` with `activeMonths: [12]` inserts `active_months: [12]`, without it inserts `active_months: null`; `updateBudget(client, 3, { activeMonths: null })` sends `{ active_months: null }`.
  - `merchants.test.ts` ("the alert path ..."): fake row has `merchant_category_id: 2, category_id: 22`; expect `txn.categoryId === 22` and the select string contains `category_id` and `merchant_is_own_account`.

- [ ] **Step 2: Run** `npx vitest run packages/supabase-queries` and confirm the new tests fail.

- [ ] **Step 3: Implement** the Interfaces above. Add `'transaction_category_id'` at the end of `V_TXN_SELECT`. `fetchAlertTransaction` selects `category_id` instead of `merchant_category_id`. Update the JSDoc of `fetchAlertTransaction` ("Transaction with its effective category").

- [ ] **Step 4: Run** `npx vitest run packages/supabase-queries`. Expected: all pass.

- [ ] **Step 5: Commit** `feat(queries): transaction category override and budget months`.

### Task 3: Transaction category selector (web)

**Files:**
- Modify: `web/dashboard/src/lib/transaction-actions.ts` (new helper)
- Test: `web/dashboard/src/lib/transaction-actions.test.ts`
- Modify: `web/dashboard/src/api/supabase-data-client.ts` (wrapper `setTransactionCategoryById(transactionId: number, categoryId: number | null)`)
- Modify: `web/dashboard/src/components/TransactionActions.tsx`

**Interfaces:**
- Consumes: `setTransactionCategory` (Task 2); `detail.category_id` from the raw `transactions` row (`fetchTransactionDetail` selects `*`).
- Produces: `inheritOptionLabel(merchantCategoryName: string | null): string` in `lib/transaction-actions.ts`.

- [ ] **Step 1: Failing tests** in `transaction-actions.test.ts`: `inheritOptionLabel('Shopping') === 'Igual que el comercio (Shopping)'`; `inheritOptionLabel(null) === 'Igual que el comercio (sin categoría)'`.
- [ ] **Step 2: Run** `npx vitest run web/dashboard/src/lib/transaction-actions.test.ts`, expect FAIL.
- [ ] **Step 3: Implement** the helper and the wrapper. In `TransactionActions`, below the merchant row, add a second labeled select `id="txn-own-category"`, label "Categoría de esta transacción": first option value `""` with `inheritOptionLabel(<merchant category name>)`, then the sorted categories (no own-account option). Value = `positiveId(detail.category_id) ?? ''`. On change: `""` sends `null`, else the id. Mutation `onSuccess` invalidates all queries, like `categoryMutation`. Status line: "Solo esta transacción." / "Guardando…" / "Guardado. Solo esta transacción." / "No se pudo guardar.". Do not render it when `merchant?.isOwnAccount`. Render it for transactions without a merchant too (needs the categories query enabled whenever the modal shows). Reuse the existing select style.
- [ ] **Step 4: Run** the test again (PASS) and `npm run build --workspace finance-agent-dashboard` (tsc passes).
- [ ] **Step 5: Commit** `feat(web): category per transaction in the transaction detail`.

### Task 4: Seasonal budgets (web)

**Files:**
- Create: `web/dashboard/src/lib/budget-season.ts`
- Test: `web/dashboard/src/lib/budget-season.test.ts`
- Modify: `web/dashboard/src/api/budgets-client.ts` (pass `activeMonths` through create and update)
- Modify: `web/dashboard/src/pages/Budgets.tsx`, `web/dashboard/src/pages/Budgets.css`

**Interfaces:**
- Consumes: `Budget.activeMonths`, `createBudget`/`updateBudget` with `activeMonths` (Task 2). `budget_status` already drops out-of-season rows (Task 1).
- Produces, in `lib/budget-season.ts`:
  - `MONTH_NAMES: readonly string[]` (`enero` ... `diciembre`).
  - `isInSeason(activeMonths: number[] | null, yearMonth: string): boolean` (`yearMonth` is `YYYY-MM`).
  - `seasonLabel(activeMonths: number[] | null): string | null` (null for all year).
  - `toggleMonth(months: number[], month: number): number[]` (sorted, no duplicates).
  - `outOfSeason<T extends { isActive: boolean; activeMonths: number[] | null }>(budgets: T[], yearMonth: string): T[]` (active and not in season).
  - `canSaveMonths(activeMonths: number[] | null): boolean` (false only for an empty array).

- [ ] **Step 1: Failing tests** in `budget-season.test.ts`:
  - `isInSeason(null, '2026-03') === true`; `isInSeason([12], '2026-12') === true`; `isInSeason([12], '2025-12') === true`; `isInSeason([12], '2026-11') === false`.
  - `seasonLabel(null) === null`; `seasonLabel([12]) === 'Solo diciembre'`; `seasonLabel([12, 11]) === 'Solo noviembre y diciembre'`; `seasonLabel([1, 2, 3]) === 'Solo enero, febrero y marzo'`.
  - `toggleMonth([12], 11)` equals `[11, 12]`; `toggleMonth([11, 12], 12)` equals `[11]`.
  - `outOfSeason` over `[{ id: 1, isActive: true, activeMonths: [12] }, { id: 2, isActive: false, activeMonths: [12] }, { id: 3, isActive: true, activeMonths: null }]`: for `'2026-11'` returns only id 1 (paused id 2 stays in "Pausados"); for `'2025-12'` returns `[]`.
  - `canSaveMonths(null) === true`; `canSaveMonths([12]) === true`; `canSaveMonths([]) === false`.
- [ ] **Step 2: Run** `npx vitest run web/dashboard/src/lib/budget-season.test.ts`, expect FAIL.
- [ ] **Step 3: Implement** the helpers.
- [ ] **Step 4: Wire the page.**
  - `FormState` gains `activeMonths: number[] | null`. `openCreate` sets `null`; `openEdit` copies `b.activeMonths`.
  - In the dialog, a "Meses" row: two radio options "Todo el año" (null) and "Solo en..." (`[]` to start, or the current list), then twelve toggle buttons (`aria-pressed`) using `MONTH_NAMES` abbreviated to three letters, shown only for "Solo en...".
  - `submitForm` blocks when `!canSaveMonths(form.activeMonths)` and shows "Elige al menos un mes." next to the toggles.
  - Save sends `activeMonths` on create and update.
  - Each card whose budget has `seasonLabel(...)` shows it as a small tag under the title.
  - New section "Fuera de temporada" (same pattern as "Pausados", hint "No cuentan este mes."), listing `outOfSeason(budgets, selectedMonth)` with label, cap, season tag, and Editar / Eliminar (reuse the confirm pattern). Paused budgets stay only in "Pausados".
  - Styles in `Budgets.css` with existing tokens (`--c-*`), following `design/BRAND_BOOK.md`.
- [ ] **Step 5: Run** the tests (PASS) and `npm run build --workspace finance-agent-dashboard`.
- [ ] **Step 6: Commit** `feat(web): budgets limited to some months`.

### Task 5: Goals use the effective category

**Files:**
- Modify: `web/dashboard/src/pages/Goals.tsx` (four `txn.merchant?.categoryId === ...` comparisons, around lines 115-220)

- [ ] **Step 1:** Replace each `txn.merchant?.categoryId` comparison with `txn.merchant?.categoryRef?.id`.
- [ ] **Step 2: Run** `npm run test:all` and `npm run build --workspace finance-agent-dashboard`. Expected: all pass, no type errors.
- [ ] **Step 3: Commit** `fix(web): goals follow the transaction's category`.

### Task 6: Rollout (each step needs the owner's go-ahead)

- [ ] **Step 1:** Run the final whole-branch review; fix findings.
- [ ] **Step 2:** Apply `20261205000001_transaction_category` to prod with `apply_migration` (name `transaction_category`). Then run `supabase/checks/transaction_category_check.sql` and `supabase/checks/budget_status_check.sql`; both must report all true.
- [ ] **Step 3:** Create the category by hand: `INSERT INTO categories (name, icon, color, description, is_default) VALUES ('Navidad', '🎄', <brand red token hex from design/BRAND_BOOK.md>, 'Gastos de temporada navideña', false);`
- [ ] **Step 4:** Push the branch and open a PR to `development`.
- [ ] **Step 5:** Web deploy (manual, `npm run deploy:dashboard`) after merge, per the owner's usual flow. The alert change in `scripts/production/budget-alerts.ts` ships with the merge to main.
- [ ] **Step 6:** Owner creates the Navidad budget ("Solo en: diciembre") from the Budgets page and tags December purchases.
