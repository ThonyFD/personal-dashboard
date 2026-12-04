# Late-fee payment alerts - design

Date: 2026-11-29. Status: approach 1 (rules in the database) chosen by the owner; builder-check questions answered by the owner; design approved by the owner 2026-11-29.

## Intent

In Control Mensual some payments charge a late fee ("recargo por mora") when they are paid after their due date. Today every pending payment gets the same treatment: one grouped push from the daily workflow (scheduled 6:00 AM Panama) listing unpaid rows due in the next 4 days. Once a payment is past its due date it drops out of that push, which is exactly when the fee starts. Goal: the owner marks the payments that charge a fee, gets an earlier and more persistent alert for each one, and never pays a late fee because a payment was forgotten.

## Goals

- Per-row flag "Genera recargo" on Control Mensual payments, with "Avisar X días antes" (1 to 31, default 7).
- "Aplicar a meses siguientes" when the flag or the days change: later months with the same description get the same values. Rows already exist up to December 2027, so marking one month alone would not cover the next ones. When later flagged rows have no valid payment day, the owner is told how many will never alert.
- A dedicated daily push for flagged payments, from X days before the due date until the row is marked paid, including after the due date ("VENCIDO hace 2 días").
- A banner at the top of Control Mensual, on web and Android, listing today's late-fee alerts with a "✓ Pagado" button.
- Same behaviour on web and Android (owner rule: features ship on both).

## Non-goals

- Recording or calculating the fee amount itself.
- Changing the generic 4-day reminder beyond removing flagged rows from it.
- Honouring `notification_preferences.enable_daily_reminders` / `reminder_time` (the sender ignores them today; unchanged).
- More than one push per day, or pushes from the 15-minute sync.
- Moving the daily trigger off GitHub's cron. Owner decision (2026-11-29): keep it. Known cost: GitHub fires the `0 11 * * *` schedule late on this repo (last 10 runs started between 12:50 PM and 5:20 PM Panama, 2 of 10 failed), so the push usually arrives in the afternoon. The in-app banner is always current. Cloud Scheduler (same mechanism as `infra/gcloud/setup-sync-dispatcher.sh`) stays a possible follow-up.
- Copying the payment day forward. "Aplicar a meses siguientes" never changes `day`; days set by hand in a given month are kept.
- Widgets, the Inicio tab, iOS.
- A "recurring payment" entity. Rows stay independent per month; propagation is a bulk update by description.

## Anti-goals

- The push and the app disagreeing about what is due. Both read the same database function.
- Old unpaid rows (for example October 2026 has 9 unpaid rows) suddenly starting to alert. Propagation only goes forward, so only rows the owner flags alert.
- Duplicate pushes: a flagged row must not also appear in the generic reminder.
- Real payment names, amounts or emails in the repo, tests, PR text or GitHub Actions logs (the repo and its Actions logs are public). Logs carry counts only.

## Constraints and facts

- Table `public.manual_transactions`: `id integer`, `year`, `month`, `day` (nullable), `description varchar`, `amount numeric`, `transaction_type` (`NULL`, `Deuda`, `Ahorro`, `Inversión`), `payment_method`, `is_paid`, `notes`, `merchant_id`, `category_id`, `created_at`, `updated_at`. RLS "Owner only" (`public.is_owner()`) for `authenticated`.
- `public.manual_transaction_due_date(year, month, day)` already turns a row into a date (day past month end gives the last day, impossible values give NULL). Migration `20261126000001_pending_payments_valid_dates.sql`.
- `public.get_pending_payments_next_days(p_days integer DEFAULT 4)` feeds the generic reminder. Only caller: `getPendingPaymentsNextDays` in `packages/supabase-queries/src/notifications.ts`, used by `scripts/production/send-notifications.ts`.
- The database time zone is UTC. 6:00 AM Panama is 11:00 UTC, so the daily job sees the right date, but the in-app banner after 7:00 PM Panama would see tomorrow if it used `CURRENT_DATE`. New functions must use `(now() AT TIME ZONE 'America/Panama')::date`.
- Sender: `.github/workflows/daily-email-sync.yml` job `send-notifications` runs `npx tsx scripts/production/send-notifications.ts` with the service role key, after the daily sync, from `main`. Push helper `scripts/production/lib/push.ts` (`sendPushToActiveSubscriptions`, `PushChannel`, tag, link, `requireInteraction`).
- Android push wiring: `android/app/src/main/java/com/thonyfd/financedashboard/push/PushRouting.kt` (channel ids and tags shared with `push.ts`, tag to tab mapping) and `PushSetup.kt` (creates channels "Presupuesto" and "Pagos", both `IMPORTANCE_DEFAULT`).
- Web push: `web/dashboard/public/firebase-messaging-sw.js` reads `tag` and `link` from `data`; no change expected.
- Shared queries: `packages/supabase-queries/src/monthly.ts` (create, update, fetch, toggle paid, camelCase mapping) and `types.ts` (`ManualTransaction`). Web wraps them in `web/dashboard/src/api/supabase-data-client.ts`.
- Web page: `web/dashboard/src/pages/MonthlyControl.tsx` (add and edit forms, table, "Copiar mes anterior" which creates each row again with `isPaid: false`).
- Android: `ui/MonthlyControlScreen.kt`, `data/models/MonthlyControlModels.kt` (`FullManualTransactionRow`, `ManualTransactionInsert`), `data/repository/MonthlyControlRepository.kt` (`copyFromPreviousMonth`, `togglePaid`). Build with gradle 8.9 and JDK 21; worktrees lack `android/local.properties`.
- Prod migrations are applied by hand with `supabase db query --linked -f <file>`, then `supabase migration repair --status applied <version>`, both only with the owner's OK.
- PR flow: feature branch into `development`, then `development` into `main`. Web deploy is manual (`npm run deploy:dashboard`). Visual style follows `design/BRAND_BOOK.md`.

## Approaches

1. **Rules in the database (chosen).** Two new SQL functions: `get_late_fee_alerts()` returns what to alert today, used by the sender, web and Android; `set_late_fee(...)` writes the flag, the days and the forward propagation in one statement. Rules live in one place, push and app can never disagree. Cost: one migration to apply in prod before anything else ships.
2. **Rules in each client.** Only new columns; web (TypeScript), Android (Kotlin) and the sender each compute the window and run the propagation as several updates. No new functions, but the rules are written three times and drift is likely (the invalid-date bug of 2026-11-26 is a precedent).
3. **Precomputed alerts table filled by the daily job.** Clients only read a table. The banner stays stale after marking paid or changing days until the next run, and adds a table and a job step.

The owner picked 1.

## Design

### Database (migration `supabase/migrations/20261204000001_late_fee_alerts.sql`)

Columns:

```sql
ALTER TABLE public.manual_transactions
  ADD COLUMN late_fee boolean NOT NULL DEFAULT false,
  ADD COLUMN alert_days_before smallint NOT NULL DEFAULT 7
    CONSTRAINT manual_transactions_alert_days_range CHECK (alert_days_before BETWEEN 1 AND 31);
```

No backfill: every existing row starts unflagged.

`public.get_late_fee_alerts()`:

- Returns `(id integer, description text, amount numeric, due_date date, days_until integer)`. `days_until` is `due_date - panama_today`, negative when overdue.
- Rows: `is_paid = false AND late_fee AND due_date IS NOT NULL AND due_date - alert_days_before <= panama_today`. No lower bound: an overdue row keeps alerting until it is marked paid.
- Ordered by `due_date, id` (overdue first).
- `LANGUAGE sql STABLE`, `SECURITY INVOKER` so RLS applies to app callers; the sender uses the service role. Same grants as the other functions: revoke from `PUBLIC, anon`, grant to `authenticated, service_role`.

`public.set_late_fee(p_id integer, p_late_fee boolean, p_alert_days_before integer, p_apply_forward boolean) RETURNS TABLE(updated integer, forward_missing_day integer)`:

- Updates the row `p_id` with both values; raises an exception if the row is not visible (wrong id, or RLS).
- When `p_apply_forward`, also updates every row with `lower(btrim(description)) = lower(btrim(<source description>))` and `(year * 12 + month) > (<source year> * 12 + <source month>)`. Earlier months are never touched. Paid future rows are updated too (they do not alert anyway).
- Turning the flag off propagates the same way. `alert_days_before` is stored as given even when the flag is off.
- Never changes `day` or any other column.
- Returns one row: `updated`, the number of rows updated (source included), and `forward_missing_day`, the number of later rows it updated that are unpaid, flagged and have no valid due date (`manual_transaction_due_date(...)` is NULL), so they will never alert. `forward_missing_day` is 0 when `p_late_fee` is false or `p_apply_forward` is false. `SECURITY INVOKER`, same grants.
- Uses the description as stored after the form saved, so a description edited in the same save matches on the new text.

`public.get_pending_payments_next_days(p_days)`: `CREATE OR REPLACE` with the same signature and grants, adding `AND NOT m.late_fee`, so flagged rows only appear in the late-fee push. Its `CURRENT_DATE` logic stays as is.

Check file `supabase/checks/late_fee_alerts_check.sql` (same style as `budget_status_check.sql`): inside a transaction that is rolled back, insert fake rows (for example "Tarjeta prueba") across past, current and future months, then assert propagation (later months only, case and space insensitive, `day` untouched), the `forward_missing_day` count, the alert window, overdue inclusion, paid and NULL-date exclusion, and the generic reminder exclusion. Every assertion selects a boolean that must be true.

### Shared queries (`packages/supabase-queries`)

- `ManualTransaction` gains `lateFee: boolean` and `alertDaysBefore: number`; create, update and fetch map them to `late_fee` / `alert_days_before`. Create defaults them to `false` / `7` when absent.
- `LateFeeAlert { id, description, amount, dueDate, daysUntil }`.
- `getLateFeeAlerts(client)` calls the RPC. `setLateFee(client, { id, lateFee, alertDaysBefore, applyForward })` calls the RPC and returns `{ updated, forwardMissingDay }`.
- Pure `lateFeeLabel(daysUntil)`: `< -1` "VENCIDO hace N días", `-1` "VENCIDO ayer", `0` "Hoy", `1` "Mañana", `> 1` "En N días". Used by the sender and the web.

### Sender (`scripts/production/send-notifications.ts`)

- Workflow: in `daily-email-sync.yml`, the `send-notifications` job keeps `needs: sync-emails` but gets `if: always()`, so the reminders still go out when the sync fails or its pending run is cancelled by a newer run in the shared `gmail-sync` concurrency group. Trigger and schedule unchanged.
- Two independent blocks: the generic reminder (unchanged text) and the late-fee push. Each catches its own error so one failing does not skip the other; the script exits 1 at the end if either failed. The generic block no longer returns early for the whole script.
- Late-fee text comes from a pure, tested function (for example `scripts/production/lib/late-fee-text.ts`):
  - Title: "⚠️ 1 pago con recargo" / "⚠️ N pagos con recargo", plus " (M vencido)" / " (M vencidos)" when any is overdue.
  - Body: one line per alert, `<label>: <description>  $<amount>`, at most 5 lines then "y N más", then "Toca para ver detalles". Order as returned (overdue first).
- Push: tag `late-fee-reminder`, channel `late_fee_alerts` (add to `PushChannel`), link `${DASHBOARD_URL}/monthly-control`, `requireInteraction: true`. Same tag every day, so today's push replaces yesterday's.
- Logs: counts only (alerts, overdue, sent, failed, deactivated).
- The push body names payments and amounts. It only goes to the owner's devices, and the owner saw and accepted the sample.

### Web (`web/dashboard`)

- Banner component at the top of `MonthlyControl.tsx`, above the month content. It loads `getLateFeeAlerts()` on mount and after every change to manual rows (create, edit, delete, toggle paid, copy month, set late fee). It always shows today's alerts, whatever month is being viewed. Hidden when there are none; on a load error it hides and logs to the console, the rest of the page keeps working.
- Each banner row: label, description, amount, "✓ Pagado". The button marks the row paid with the existing toggle, then reloads the banner and the month. Overdue rows use the brand's danger colour, the rest its warning colour (`design/BRAND_BOOK.md`).
- Add and edit forms: checkbox "Genera recargo". When checked: number input "Avisar X días antes" (1 to 31, default 7). The flag requires a day on the row being saved: without one the form shows "Agrega el día de pago para activar alertas" and does not save the flag.
- Checkbox "Aplicar a meses siguientes" appears whenever the flag or the days differ from the saved values (and on create with the flag on). Default: checked when the result is flag on (turning it on, or changing the days); unchecked when turning the flag off, so stopping later alerts is always an explicit choice (owner decision).
- Save: the row is created or updated as today; then, if the flag or the days changed (or on create with the flag on), the page calls `setLateFee` with the checkbox value as `applyForward`, and reloads the month. If `forwardMissingDay > 0`, it shows "N meses siguientes no tienen día de pago y no avisarán" (singular "1 mes siguiente no tiene día de pago y no avisará").
- Table: an icon next to the description of flagged rows, with a tooltip "Genera recargo · avisa N días antes".
- "Copiar mes anterior" copies `lateFee` and `alertDaysBefore`.

### Android (`android/`)

- Models: `FullManualTransactionRow` and `ManualTransactionInsert` gain `@SerialName("late_fee") lateFee: Boolean = false` and `@SerialName("alert_days_before") alertDaysBefore: Int = 7`. New `LateFeeAlertRow`.
- Repository: `fetchLateFeeAlerts()` and `setLateFee(...)` through `postgrest.rpc`; `copyFromPreviousMonth` carries both fields.
- `MonthlyControlScreen.kt`: same banner as the first item of the screen, same rows and "✓ Pagado" behaviour; same form fields, "Aplicar a meses siguientes" visibility and defaults, validation, save sequence and missing-day warning; same row icon.
- Kotlin twin of `lateFeeLabel` with the same strings.
- Push: `CHANNEL_LATE_FEE = "late_fee_alerts"` and `TAG_LATE_FEE_REMINDER = "late-fee-reminder"` in `PushRouting.kt`; `channelForTag` and `tabForPushTag` map the tag to that channel and to `AppTab.Control`. `PushSetup` creates a third channel "Pagos con recargo", `IMPORTANCE_HIGH`, description "Avisos diarios de pagos que generan recargo por mora".

## Rollout order

1. With the owner's OK: apply the migration in prod by hand, run `migration repair` for `20261204000001`, run the check file (all true).
2. PR from `feat/late-fee-alerts` into `development`, then `development` into `main`. The sender calls the new function from `main`, so step 1 must come first or the daily job fails.
3. Web deploy from `main` (`npm run deploy:dashboard`).
4. Android build installed on the owner's phone.

Old web or Android builds keep working against the new schema (columns have defaults); they just do not show or copy the flag.

## Testing

- SQL: the check file above.
- Vitest: `lateFeeLabel`; the "Aplicar a meses siguientes" default rule (pure function); the missing-day warning text; late-fee push text (singular and plural, overdue suffix, 5-line cap with "y N más"); `monthly.ts` mapping of the two fields; `setLateFee` / `getLateFeeAlerts` RPC calls with a mocked client, following the existing `*.test.ts` files.
- Android unit tests: routing of the new tag to its channel and to the Control tab (extend `PushRoutingTest.kt`); Kotlin label helper.
- Web UI: `tsc`, `vitest`, `vite build`. The mocked preview harness is optional; the owner checks the final look on the device.
- Test data uses fake names only.

## Owner decisions

- Approach 1, rules in the database.
- "Aplicar a meses siguientes" by description; per-payment days (1 to 31, default 7); alerts continue after the due date until paid; push plus banner on web and Android.
- Keep GitHub's cron as the daily trigger.
- Turning the flag off offers "Aplicar a meses siguientes" unchecked by default.
- Never copy the day forward; warn about later rows with no valid day.

## Calls Claude made (for the owner to check)

- Description match ignores case and leading or trailing spaces; propagation never touches earlier months; turning off can propagate when the owner ticks the box.
- The reminders job runs even when the sync job fails or is cancelled.
- Days range 1 to 31, default 7. The flag needs a day of payment.
- Alerts keep going after the due date with no end until paid.
- Separate push, removed from the generic reminder; new Android channel with high importance.
- Banner shows today's alerts on every month, hides when empty or on error.
- Banner and push use the Panama date.
- A failure in one push block does not stop the other.

## Left to the builder

- Exact component split, file names inside the web and Android source trees, and styling within the Brand Book.
- The icon for flagged rows.
- Whether the web banner uses the page's existing load pattern or a small hook.
- Migration filename date if work starts on another day.
