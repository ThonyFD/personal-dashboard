# Per-transaction category and seasonal budgets

Date: 2026-12-05. Status: approved by the owner.

## Intent

The owner wants a "Navidad" budget that only shows in December. Christmas spending happens at
everyday merchants (online stores, supermarkets, shops) whose category is already Shopping or
Groceries, so a category that only follows the merchant cannot capture it. The owner will tag
December transactions as "Navidad" by hand. That needs each transaction to be able to carry its
own category instead of always inheriting the merchant's.

## Goals

- A transaction can have its own category. Empty means "same as the merchant", as today.
- Every surface that groups by category uses the **effective category**:
  the transaction's own category when set, otherwise the merchant's.
- A budget can be limited to some months of the year (`active_months`). Outside those months it
  does not show on the Budgets page (cards, totals, chart) and does not drive push alerts.
- A "Navidad" category exists in prod; the owner creates its December budget from the page.

## Non-goals

- Tagging many transactions at once.
- Editing a transaction's category from the Android app (Android only displays it).
- A Navidad alert at purchase time: a new purchase arrives with the merchant's category and only
  counts toward Navidad once the owner tags it.

## Anti-goals

- Own-account transfers must never start counting in budgets or categories because a
  transaction was tagged.
- Changing a merchant's category must not overwrite transactions that have their own category.

## Approaches considered

1. Category "Navidad" and move whole merchants into it. No new code, but the merchant moves for
   every month, so a store used all year would leave Shopping in March too. Rejected.
2. **Per-transaction category, tagged by hand (chosen by the owner).** Exact: the tagged purchase
   counts in Navidad and not in Shopping that month. Costs one column, a view change and a
   selector in the transaction detail.
3. A December cap over existing categories (for example Shopping + Entertainment). No tagging,
   but it counts everything in those categories and overlaps with their own budgets. Rejected.

## Design

### Database (migration `20261205000001_transaction_category.sql`)

- `transactions.category_id bigint NULL REFERENCES categories(id) ON DELETE SET NULL`, indexed.
  Deleting a category sends its tagged transactions back to inheriting.
- `budgets.active_months smallint[] NULL`, each value 1..12, no empty array. NULL = all year.
- Effective category:
  `CASE WHEN COALESCE(m.is_own_account, false) THEN NULL ELSE COALESCE(t.category_id, m.category_id) END`.
  Own account wins (owner's call delegated: keeps own transfers out of everything).
- `v_transactions`: the `categories` join uses the effective category, so `category_id`,
  `category_name`, `category_icon`, `category_color` become effective. New last column
  `transaction_category_id` (the raw override). `merchant_category_id` keeps the merchant's.
- `budget_status()`: spend grouped by effective category; skips budgets whose `active_months`
  does not contain the month of `p_as_of`. Signature and output columns unchanged.
- The view keeps every existing column in place, so the deployed web and Android keep working
  between the migration and the new web deploy.

### Shared queries (`packages/supabase-queries`)

- `Transaction` gains `categoryOverrideId: number | null`. `merchant.categoryRef` now carries the
  effective category (from the view), so pages that already read it need no change.
- `setTransactionCategory(client, transactionId, categoryId | null)`.
- `fetchAlertTransaction` reads the effective `category_id` instead of `merchant_category_id`.
- `Budget` gains `activeMonths: number[] | null`; create and update accept it.

### Web

- Transaction detail (`TransactionActions`): new select "Categoría de esta transacción" with
  "Igual que el comercio (X)" plus every category. Saving refreshes the same queries the
  merchant category change refreshes, plus budgets. The merchant select stays as it is.
  Hidden for own-account merchants.
- Budgets form: "Meses" with "Todo el año" or "Solo en…" and twelve month toggles.
  Seasonal cards show a tag such as "Solo diciembre".
- Out-of-season budgets: not in cards, totals or chart; listed in a small
  "Fuera de temporada" section (like "Pausados") so they can be edited or deleted
  (builder's call made in conversation, owner approved).
- Goals: compares against the effective category instead of `merchant.categoryId`.

### Ingestor

No change to ingestion: new transactions have no own category and inherit. The budget alert
uses `fetchAlertTransaction`, which now returns the effective category.

## Rollout

1. Branch `feat/transaction-category` from `development`, PR to `development`.
2. Apply the migration to prod by hand (after owner confirmation), then create the
   "Navidad" 🎄 category by hand.
3. Web deploy is manual (Firebase Hosting); the ingestor change ships with the merge to main.
4. The owner creates the Navidad budget with "Solo en: diciembre" from the Budgets page.

## Left to the builder

- Exact copy and layout of the month toggles and the "Fuera de temporada" row, following
  `design/BRAND_BOOK.md` and the existing Budgets styles.
- Test split between the shared package (vitest) and the page.
