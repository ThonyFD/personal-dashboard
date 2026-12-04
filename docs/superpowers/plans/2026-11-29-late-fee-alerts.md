# Late-fee Payment Alerts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Control Mensual payments can be flagged "Genera recargo" with "Avisar X días antes"; flagged unpaid payments get their own daily push and a banner on web and Android, from X days before the due date until marked paid.

**Architecture:** All rules live in Postgres: `get_late_fee_alerts()` decides what alerts today (Panama date) and `set_late_fee()` writes the flag with optional forward propagation by description. The daily sender, the web page and the Android screen only call those two functions, so they always agree.

**Tech Stack:** Supabase Postgres 17 (SQL functions, RLS "Owner only"), TypeScript (`@personal-dashboard/supabase-queries`, tsx scripts, vitest 1.x), React 18 + Vite (`web/dashboard`), Kotlin + Jetpack Compose + supabase-kt 3.1.4 (`android/`), GitHub Actions, FCM.

**Spec:** `docs/superpowers/specs/2026-11-29-late-fee-alerts-design.md` (read it with this plan; it holds the reasons).

## Global Constraints

- Work in worktree `/Users/thonyfd/projects/personal-dashboard/.worktrees/late-fee-alerts`, branch `feat/late-fee-alerts` (from `origin/development`). Never touch the main checkout (it has uncommitted Yappy work).
- Never use the em dash character in code, comments, copy, commits or PR text.
- Public repo and public Actions logs: test data uses fake names only (for example "Tarjeta prueba", "Luz prueba"); logs print counts only, never descriptions, amounts or emails.
- Columns: `late_fee boolean NOT NULL DEFAULT false`, `alert_days_before smallint NOT NULL DEFAULT 7`, CHECK `alert_days_before BETWEEN 1 AND 31` named `manual_transactions_alert_days_range`.
- "Today" is `(now() AT TIME ZONE 'America/Panama')::date`, never `CURRENT_DATE`, in every new function.
- Push: tag `late-fee-reminder`, channel `late_fee_alerts`, link `${DASHBOARD_URL}/monthly-control`, `requireInteraction: true`.
- Android channel: id `late_fee_alerts`, name "Pagos con recargo", `IMPORTANCE_HIGH`, description "Avisos diarios de pagos que generan recargo por mora".
- Exact Spanish copy: "Genera recargo", "Avisar X días antes" (label "Avisar días antes" with the number input), "Aplicar a meses siguientes", "✓ Pagado", "Agrega el día de pago para activar alertas", "N meses siguientes no tienen día de pago y no avisarán", "1 mes siguiente no tiene día de pago y no avisará", tooltip "Genera recargo · avisa N días antes".
- Labels: `daysUntil < -1` "VENCIDO hace N días", `-1` "VENCIDO ayer", `0` "Hoy", `1` "Mañana", `> 1` "En N días".
- Web and Android ship the same behaviour (owner rule). Styling follows `design/BRAND_BOOK.md`; web uses `--c-negative` (overdue) and `--c-warning` (upcoming), Android uses `AppTheme.colors.negative` / `.warning` (the screen's `RED` / `ORANGE`).
- Nothing touches prod (database, `main`, Firebase Hosting, the owner's phone) without the owner's explicit OK in that moment. Task 10 holds every prod step.

## Review Focus

1. Editing a flagged row on Android (amount, notes) must keep its flag: the update payload always carries the row's `late_fee` and `alert_days_before`. Test in Task 7.
2. After 7:00 PM Panama the database date is already tomorrow in UTC; the banner must still say "Hoy" for today's payment. Functions take a `p_today` parameter defaulting to the Panama date; the check pins it, and clients never pass it. Tests in Tasks 1 and 2.
3. Renaming a payment and flagging it in the same save must propagate by the new name: the row is saved before `set_late_fee` runs. Order tests in Tasks 4 and 7.
4. A payment on day 31 in a 30-day month alerts with due date the 30th (existing `manual_transaction_due_date`). Assertion in Task 1.
5. Turning the flag off with "Aplicar a meses siguientes" unchecked leaves later months flagged. Assertion in Task 1.

---

### Task 1: Database migration and check

**Files:**
- Create: `supabase/migrations/20261204000001_late_fee_alerts.sql`
- Create: `supabase/checks/late_fee_alerts_check.sql`

**Interfaces:**
- Produces (SQL, all `SECURITY INVOKER`, `REVOKE EXECUTE ... FROM PUBLIC, anon`, `GRANT EXECUTE ... TO authenticated, service_role`):
  - `public.get_late_fee_alerts(p_today date DEFAULT (now() AT TIME ZONE 'America/Panama')::date) RETURNS TABLE(id integer, description text, amount numeric, due_date date, days_until integer)`, `LANGUAGE sql STABLE`.
  - `public.set_late_fee(p_id integer, p_late_fee boolean, p_alert_days_before integer, p_apply_forward boolean) RETURNS TABLE(updated integer, forward_missing_day integer)`, `LANGUAGE plpgsql`.
  - `public.get_pending_payments_next_days(p_days integer DEFAULT 4)`: same signature and return type, adds `AND NOT m.late_fee`.

- [ ] **Step 1: Write the check file** in the style of `supabase/checks/budget_status_check.sql`: header comment (not a migration, run by hand, results in the error message), one `DO $$` block that ends with `RAISE EXCEPTION 'LATE FEE CHECK RESULTS: %', results` so every row rolls back. Test rows live in year 2099. Scenario, with `p_today = '2099-06-10'`:
  - "Tarjeta prueba" rows: 2099-05 day 5 unpaid, 2099-06 day 15 unpaid, 2099-07 day 15 unpaid, 2099-08 with description "  TARJETA PRUEBA " day NULL unpaid. 2099-06 is the source.
  - "Luz prueba" 2099-06 day 12 unpaid, flagged, `alert_days_before = 3`.
  - "Agua prueba" 2099-06 day 31 (June has 30 days), flagged, `alert_days_before = 20`.
  - "Gas prueba" 2099-06 day 8 unpaid flagged (overdue 2 days); "Pagada prueba" 2099-06 day 11 paid flagged.
  - "Otro prueba" 2099-06 day 11 unpaid, not flagged.

  Checks (each `name=true` appended to `results`):
  - `set_on`: `set_late_fee(<2099-06 Tarjeta>, true, 10, true)` returns `updated = 3`, `forward_missing_day = 1`.
  - `forward_only`: the 2099-05 Tarjeta row is still `late_fee = false`; the 2099-07 and 2099-08 rows are `true` with `alert_days_before = 10`; every Tarjeta row keeps its original `day`.
  - Every alert assertion filters `get_late_fee_alerts(...)` to the ids of the test rows, so real flagged rows (all overdue as of 2099) never mix in.
  - `alerts_window`: `get_late_fee_alerts('2099-06-10')` returns exactly Gas (`days_until = -2`), Luz (`2`), Tarjeta 2099-06 (`5`), Agua (`20`), in that order. The 2099-07 Tarjeta row is absent (its window opens 2099-07-05).
  - `short_month`: the Agua row has `due_date = '2099-06-30'`.
  - `excludes_paid_unflagged_nodate`: Pagada, Otro and the 2099-08 NULL-day row are absent.
  - `generic_excludes_flagged`: `get_pending_payments_next_days(4)` cannot be pinned to 2099 (it uses `CURRENT_DATE`), so assert on its definition instead: `pg_get_functiondef('public.get_pending_payments_next_days(integer)'::regprocedure) LIKE '%NOT m.late_fee%'`.
  - `off_no_forward`: `set_late_fee(<2099-06 Tarjeta>, false, 10, false)` returns `updated = 1`, `forward_missing_day = 0`; 2099-07 is still `late_fee = true`.
  - `off_forward`: `set_late_fee(<2099-06 Tarjeta>, false, 10, true)` returns `forward_missing_day = 0`; 2099-07 and 2099-08 are now `false`.
  - `missing_row`: `set_late_fee(-1, true, 7, false)` raises (catch with a nested `BEGIN ... EXCEPTION WHEN OTHERS` and record true).
  - `days_range`: an update to `alert_days_before = 0` raises `check_violation`.
  - `panama_default`: `pg_get_function_arguments('public.get_late_fee_alerts(date)'::regprocedure) LIKE '%America/Panama%'`.

- [ ] **Step 2: Write the migration**: header comment with the why (link the spec path); `p_today` on `get_late_fee_alerts` exists only so the check can pin a date (the spec's no-argument call still works; clients never pass it); the `ALTER TABLE` from Global Constraints; the three functions as specified in the spec section "Database" (propagation match `lower(btrim(description))`, later months by `year * 12 + month`, never touches `day`, raises when `p_id` is not visible, `forward_missing_day` counts later updated rows that are unpaid with `manual_transaction_due_date(year, month, day) IS NULL`, and is 0 unless `p_late_fee AND p_apply_forward`); grants as in Interfaces; `COMMENT ON FUNCTION` for each new function.

- [ ] **Step 3: Dry run against prod inside a rolled-back transaction. Ask the owner first** ("¿Corro la migración y el check en prod dentro de una transacción que se revierte? No queda nada aplicado."). With the OK, build `/private/tmp/claude-501/-Users-thonyfd-projects-personal-dashboard/870f1b19-0518-4432-8e4e-3950f353de35/scratchpad/late_fee_dry_run.sql` = `BEGIN;` + migration + check + `ROLLBACK;` and run `supabase db query --linked -f <that file>` from the worktree root (project already linked in the main checkout; if the worktree is not linked, run it from `/Users/thonyfd/projects/personal-dashboard` with the absolute path).
  Expected: the error text `LATE FEE CHECK RESULTS:` followed only by `=true` entries. Then confirm nothing persisted: `SELECT count(*) FROM information_schema.columns WHERE table_name = 'manual_transactions' AND column_name = 'late_fee'` returns 0.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20261204000001_late_fee_alerts.sql supabase/checks/late_fee_alerts_check.sql
git commit -m "feat(db): late-fee flag, alert window and forward propagation"
```

### Task 2: Shared queries

**Files:**
- Create: `packages/supabase-queries/src/late-fee.ts`
- Create: `packages/supabase-queries/src/late-fee.test.ts`
- Create: `packages/supabase-queries/src/monthly.test.ts`
- Modify: `packages/supabase-queries/src/types.ts` (`ManualTransaction`, around line 106)
- Modify: `packages/supabase-queries/src/monthly.ts` (`createManualTransaction`, `updateManualTransaction`, `mapManualTxn`)
- Modify: `packages/supabase-queries/src/index.ts`

**Interfaces:**
- Produces:
  - `ManualTransaction` gains `lateFee: boolean; alertDaysBefore: number;` (required).
  - `createManualTransaction(client, t: Omit<ManualTransaction, 'id' | 'lateFee' | 'alertDaysBefore'> & Partial<Pick<ManualTransaction, 'lateFee' | 'alertDaysBefore'>>): Promise<number>` sends `late_fee: t.lateFee ?? false`, `alert_days_before: t.alertDaysBefore ?? 7`.
  - `updateManualTransaction` patches `late_fee` / `alert_days_before` when defined.
  - `interface LateFeeAlert { id: number; description: string; amount: number; dueDate: string; daysUntil: number }`
  - `interface SetLateFeeInput { id: number; lateFee: boolean; alertDaysBefore: number; applyForward: boolean }`
  - `interface SetLateFeeResult { updated: number; forwardMissingDay: number }`
  - `getLateFeeAlerts(client: SupabaseClient): Promise<LateFeeAlert[]>`
  - `setLateFee(client: SupabaseClient, input: SetLateFeeInput): Promise<SetLateFeeResult>`
  - `lateFeeLabel(daysUntil: number): string`
  - All exported from `index.ts` (types with `export type`).

- [ ] **Step 1: Install dependencies in the worktree**: `npm ci` at the worktree root. Expected: exits 0.

- [ ] **Step 2: Write the failing tests** (fake RPC client as in `budgets.test.ts`):

```ts
// late-fee.test.ts
describe('lateFeeLabel', () => {
  it('names overdue, today, tomorrow and later days', () => {
    expect(lateFeeLabel(-5)).toBe('VENCIDO hace 5 días');
    expect(lateFeeLabel(-1)).toBe('VENCIDO ayer');
    expect(lateFeeLabel(0)).toBe('Hoy');
    expect(lateFeeLabel(1)).toBe('Mañana');
    expect(lateFeeLabel(6)).toBe('En 6 días');
  });
});
describe('getLateFeeAlerts', () => {
  it('calls get_late_fee_alerts with no arguments and maps numeric strings', async () => {
    // rpc spy records (name, args); returns [{ id: 3, description: 'Tarjeta prueba', amount: '250.00', due_date: '2026-12-01', days_until: -2 }]
    // expect name 'get_late_fee_alerts', args undefined or {} (never p_today)
    // expect [{ id: 3, description: 'Tarjeta prueba', amount: 250, dueDate: '2026-12-01', daysUntil: -2 }]
  });
  it('throws the RPC error', async () => { /* rejects.toBe(error) */ });
});
describe('setLateFee', () => {
  it('sends snake_case arguments and maps the single result row', async () => {
    // args toEqual { p_id: 9, p_late_fee: true, p_alert_days_before: 10, p_apply_forward: true }
    // data [{ updated: 3, forward_missing_day: 1 }] -> { updated: 3, forwardMissingDay: 1 }
  });
});
// monthly.test.ts
describe('manual transaction late-fee fields', () => {
  it('fetch maps late_fee and alert_days_before', async () => { /* row with late_fee true, alert_days_before 10 -> lateFee true, alertDaysBefore 10 */ });
  it('create defaults to false and 7 when absent', async () => { /* insert payload has late_fee false, alert_days_before 7 */ });
  it('update only patches late-fee fields when given', async () => { /* updates { amount: 5 } -> patch has no late_fee key; { lateFee: true, alertDaysBefore: 3 } -> late_fee true, alert_days_before 3 */ });
});
```

- [ ] **Step 3: Run them to see them fail**: `npx vitest run packages/supabase-queries/src/late-fee.test.ts packages/supabase-queries/src/monthly.test.ts`. Expected: FAIL (missing exports / fields).

- [ ] **Step 4: Implement** the Interfaces above. `getLateFeeAlerts` calls `client.rpc('get_late_fee_alerts')` with no second argument. `setLateFee` reads `data[0]`.

- [ ] **Step 5: Run the tests**: same command, then `npx vitest run packages/supabase-queries`. Expected: all PASS.

- [ ] **Step 6: Commit**: `git add packages/supabase-queries && git commit -m "feat(queries): late-fee alerts, set_late_fee and labels"`

### Task 3: Daily sender

**Files:**
- Create: `scripts/production/lib/late-fee-text.ts`
- Create: `scripts/production/lib/late-fee-text.test.ts`
- Create: `scripts/production/send-notifications.test.ts`
- Modify: `scripts/production/lib/push.ts:19` (`PushChannel`)
- Modify: `scripts/production/send-notifications.ts`
- Modify: `.github/workflows/daily-email-sync.yml` (job `send-notifications`)

**Interfaces:**
- Consumes: `getLateFeeAlerts`, `LateFeeAlert`, `lateFeeLabel`, `formatUsd` from `@personal-dashboard/supabase-queries`; `sendPushToActiveSubscriptions`, `PushPayload`, `PushResult` from `./lib/push`.
- Produces:
  - `PushChannel = 'budget_alerts' | 'payment_reminders' | 'late_fee_alerts'`
  - `buildLateFeeNotification(alerts: LateFeeAlert[]): { title: string; body: string }` in `late-fee-text.ts`
  - In `send-notifications.ts`: `interface NotificationDeps { fetchPending(): Promise<PendingPayment[]>; fetchLateFee(): Promise<LateFeeAlert[]>; push(p: PushPayload): Promise<PushResult> }` and `runNotifications(deps: NotificationDeps): Promise<{ failed: boolean }>`. The `if (fileURLToPath(...))` entry builds real deps, calls it, and exits 1 when `failed`.

- [ ] **Step 1: Write the failing tests**

```ts
// late-fee-text.test.ts (fake names; dueDate values irrelevant to the text)
it('singular title without overdue', () => {
  expect(buildLateFeeNotification([a({ daysUntil: 1, description: 'Luz prueba', amount: 48.3 })]))
    .toEqual({ title: '⚠️ 1 pago con recargo', body: 'Mañana: Luz prueba  $48.30\nToca para ver detalles' });
});
it('plural title with overdue count', () => {
  // daysUntil -2, -1, 3 -> title '⚠️ 3 pagos con recargo (2 vencidos)'
  // one overdue of two -> '⚠️ 2 pagos con recargo (1 vencido)'
});
it('caps the list at 5 lines and adds y N más', () => {
  // 7 alerts -> 5 alert lines, then 'y 2 más', then 'Toca para ver detalles'
});
// send-notifications.test.ts
it('sends the late-fee push with its tag, channel and link', async () => {
  // fetchPending -> [], fetchLateFee -> [one alert]; push called once with
  // expect.objectContaining({ tag: 'late-fee-reminder', channel: 'late_fee_alerts', requireInteraction: true, link: expect.stringMatching(/\/monthly-control$/) })
});
it('skips each push when its list is empty', async () => { /* both [] -> push not called, failed false */ });
it('a failing generic block does not stop the late-fee push', async () => {
  // fetchPending rejects; fetchLateFee -> [one]; push called once with tag 'late-fee-reminder'; result.failed === true
});
it('a failing late-fee block does not stop the generic push', async () => {
  // fetchLateFee rejects; fetchPending -> [one]; push called once with tag 'payment-reminder'; failed true
});
```

- [ ] **Step 2: Run them to see them fail**: `npx vitest run scripts/production/lib/late-fee-text.test.ts scripts/production/send-notifications.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement**: amounts with `formatUsd`; lines `` `${lateFeeLabel(d)}: ${description}  ${formatUsd(amount)}` `` in the order received. `runNotifications` runs the generic block (existing `buildNotificationText`, unchanged text and payload) and the late-fee block each in its own try/catch; logs counts only (`late-fee alerts: N, overdue: M, sent/failed/deactivated`). Remove the early `return` that ends the whole script when there are no generic payments.

- [ ] **Step 4: Workflow**: in `daily-email-sync.yml`, job `send-notifications`, add `if: always()` under `needs: sync-emails`. Nothing else changes.

- [ ] **Step 5: Run tests**: `npx vitest run scripts/production`. Expected: all PASS (including existing `push.test.ts`, `budget-alerts.test.ts`).

- [ ] **Step 6: Commit**: `git add scripts/production .github/workflows/daily-email-sync.yml && git commit -m "feat(notify): daily late-fee push, independent from the generic reminder"`

### Task 4: Web late-fee rules and data wrappers

**Files:**
- Create: `web/dashboard/src/lib/late-fee.ts`
- Create: `web/dashboard/src/lib/late-fee.test.ts`
- Modify: `web/dashboard/src/api/supabase-data-client.ts` (next to the manual transaction wrappers, around line 251)

**Interfaces:**
- Consumes: `LateFeeAlert`, `SetLateFeeInput`, `SetLateFeeResult`, `getLateFeeAlerts`, `setLateFee`, `lateFeeLabel` (Task 2).
- Produces:
  - `supabase-data-client.ts`: `fetchLateFeeAlerts(): Promise<LateFeeAlert[]>`, `setManualTransactionLateFee(input: SetLateFeeInput): Promise<SetLateFeeResult>`; re-export `type LateFeeAlert`. The `createManualTransaction` wrapper's parameter type follows the Task 2 create signature (late-fee fields optional).
  - `late-fee.ts`:
    - `interface LateFeeValues { lateFee: boolean; alertDaysBefore: number }`
    - `DEFAULT_ALERT_DAYS = 7`, `LATE_FEE_NEEDS_DAY = 'Agrega el día de pago para activar alertas'`
    - `parseAlertDays(text: string): number | null` (integer 1..31, else null)
    - `lateFeeChanged(saved: LateFeeValues | null, next: LateFeeValues): boolean` (create: `next.lateFee`; edit: either field differs)
    - `applyForwardDefault(next: LateFeeValues): boolean` (`next.lateFee`)
    - `missingDayWarning(count: number): string | null`
    - `saveWithLateFee(deps: { saveRow(): Promise<number>; setLateFee(input: SetLateFeeInput): Promise<SetLateFeeResult> }, saved: LateFeeValues | null, next: LateFeeValues, applyForward: boolean): Promise<{ id: number; warning: string | null }>`

- [ ] **Step 1: Write the failing tests**

```ts
it('parseAlertDays accepts 1..31 integers only', () => {
  expect(parseAlertDays('7')).toBe(7); expect(parseAlertDays('31')).toBe(31);
  expect(parseAlertDays('0')).toBeNull(); expect(parseAlertDays('32')).toBeNull();
  expect(parseAlertDays('2.5')).toBeNull(); expect(parseAlertDays('')).toBeNull();
});
it('lateFeeChanged', () => {
  expect(lateFeeChanged(null, { lateFee: false, alertDaysBefore: 7 })).toBe(false);
  expect(lateFeeChanged(null, { lateFee: true, alertDaysBefore: 7 })).toBe(true);
  expect(lateFeeChanged({ lateFee: true, alertDaysBefore: 7 }, { lateFee: true, alertDaysBefore: 10 })).toBe(true);
  expect(lateFeeChanged({ lateFee: true, alertDaysBefore: 7 }, { lateFee: true, alertDaysBefore: 7 })).toBe(false);
});
it('apply forward is checked when the result is on, unchecked when turning off', () => {
  expect(applyForwardDefault({ lateFee: true, alertDaysBefore: 7 })).toBe(true);
  expect(applyForwardDefault({ lateFee: false, alertDaysBefore: 7 })).toBe(false);
});
it('missingDayWarning', () => {
  expect(missingDayWarning(0)).toBeNull();
  expect(missingDayWarning(1)).toBe('1 mes siguiente no tiene día de pago y no avisará');
  expect(missingDayWarning(3)).toBe('3 meses siguientes no tienen día de pago y no avisarán');
});
it('saveWithLateFee saves the row before set_late_fee', async () => {
  // calls array records 'saveRow' then 'setLateFee'; setLateFee got { id: 9, lateFee: true, alertDaysBefore: 10, applyForward: true }
  // setLateFee returns { updated: 3, forwardMissingDay: 1 } -> warning '1 mes siguiente no tiene día de pago y no avisará'
});
it('saveWithLateFee skips set_late_fee when nothing changed', async () => { /* only 'saveRow'; warning null */ });
```

- [ ] **Step 2: Run them to see them fail**: `npx vitest run web/dashboard/src/lib/late-fee.test.ts`. Expected: FAIL.

- [ ] **Step 3: Implement** the Interfaces above.

- [ ] **Step 4: Run tests**: same command. Expected: PASS.

- [ ] **Step 5: Commit**: `git add web/dashboard/src/lib/late-fee.ts web/dashboard/src/lib/late-fee.test.ts web/dashboard/src/api/supabase-data-client.ts && git commit -m "feat(web): late-fee form rules and data wrappers"`

### Task 5: Web banner

**Files:**
- Create: `web/dashboard/src/components/LateFeeBanner.tsx`
- Modify: `web/dashboard/src/pages/MonthlyControl.tsx` (state, `loadMonthData`, render after `monthly-control-header`)
- Modify: `web/dashboard/src/pages/MonthlyControl.css`

**Interfaces:**
- Consumes: `fetchLateFeeAlerts`, `toggleManualTransactionPaidStatus` (data client), `lateFeeLabel`, `formatUsd`.
- Produces: `LateFeeBanner(props: { alerts: LateFeeAlert[]; payingId: number | null; onPaid(id: number): void })`, renders nothing when `alerts` is empty. In the page: `lateFeeAlerts` state and `reloadLateFeeAlerts(): Promise<void>` (Task 6 calls it after saves).

- [ ] **Step 1: Copy the untracked entry file** so the web builds in this worktree: `cp /Users/thonyfd/projects/personal-dashboard/web/dashboard/index.html web/dashboard/index.html` (gitignored, never commit it).

- [ ] **Step 2: Implement the banner**: title "⚠️ Pagos con recargo"; one row per alert with label, description, amount, button "✓ Pagado" (disabled while `payingId === alert.id`). Overdue rows (`daysUntil < 0`) use `--c-negative`, others `--c-warning`. Layout must hold on phone width (row wraps, button stays reachable).

- [ ] **Step 3: Wire the page**: `reloadLateFeeAlerts` catches errors, logs `console.error('Error loading late-fee alerts:', error)` and sets `[]`. Call it on mount and whenever `loadMonthData` runs, independent of the month shown. `onPaid(id)`: `toggleManualTransactionPaidStatus(id, true)`, then reload alerts and, if the row belongs to the month on screen, set its `isPaid` in `transactions`; on failure `alert('Error al marcar el pago')` and keep the row. Also call `reloadLateFeeAlerts` after `handleTogglePaid`, `handleDeleteTransaction` and the copy-month handler.

- [ ] **Step 4: Verify**: `npx tsc -p web/dashboard --noEmit` then `npm run build --workspace finance-agent-dashboard`. Expected: both exit 0.

- [ ] **Step 5: Commit**: `git add web/dashboard/src/components/LateFeeBanner.tsx web/dashboard/src/pages/MonthlyControl.tsx web/dashboard/src/pages/MonthlyControl.css && git commit -m "feat(web): late-fee alerts banner in Control Mensual"`

### Task 6: Web forms, row icon and copy month

**Files:**
- Create: `web/dashboard/src/components/LateFeeFields.tsx`
- Modify: `web/dashboard/src/pages/MonthlyControl.tsx` (`CombinedTransaction`, `loadMonthData` mapping, `handleSaveTransaction`, `handleUpdateTransaction`, copy-month loop, table row, `TransactionForm`, `TransactionEditRow`)

**Interfaces:**
- Consumes: Task 4 rules and `setManualTransactionLateFee`; Task 5 `reloadLateFeeAlerts`.
- Produces: `CombinedTransaction` gains `lateFee: boolean; alertDaysBefore: number`. `LateFeeFields(props: { day: string; saved: LateFeeValues | null; value: LateFeeValues; applyForward: boolean; onChange(value: LateFeeValues, applyForward: boolean): void })`.

- [ ] **Step 1: `LateFeeFields`**: checkbox "Genera recargo"; when on, number input labelled "Avisar días antes" (min 1, max 31); checkbox "Aplicar a meses siguientes" shown when `lateFeeChanged(saved, value)`, its value reset to `applyForwardDefault(value)` each time the flag toggles; when the flag is on and `day` is empty, show `LATE_FEE_NEEDS_DAY`.

- [ ] **Step 2: Forms**: add `LateFeeFields` to `TransactionForm` (as one more grid cell) and to `TransactionEditRow` (below the description input, inside the same cell). Both block submit while the flag is on with no day or with `parseAlertDays(...) === null`. `onSave` payloads carry `lateFee`, `alertDaysBefore` and `applyForward`.

- [ ] **Step 3: Save handlers**: `handleSaveTransaction` and `handleUpdateTransaction` go through `saveWithLateFee` (`saveRow` = the existing create/update call, which now also writes `lateFee` / `alertDaysBefore`; `saved` = `null` on create, the row's values on edit). Update the row in local state, call `reloadLateFeeAlerts()`, and if `warning` is not null show it with `alert(warning)`.

- [ ] **Step 4: Table and copy**: in the description cell of flagged rows render an icon with `title="Genera recargo · avisa N días antes"`; the copy-month loop passes `lateFee: txn.lateFee, alertDaysBefore: txn.alertDaysBefore`; `loadMonthData` maps both fields.

- [ ] **Step 5: Verify**: `npx vitest run web/dashboard` then `npm run build --workspace finance-agent-dashboard`. Expected: PASS and exit 0.

- [ ] **Step 6: Commit**: `git add web/dashboard/src && git commit -m "feat(web): flag late-fee payments in Control Mensual forms"`

### Task 7: Android data and rules

**Files:**
- Create: `android/app/src/main/java/com/thonyfd/financedashboard/ui/LateFeeRules.kt`
- Create: `android/app/src/test/java/com/thonyfd/financedashboard/ui/LateFeeRulesTest.kt`
- Create: `android/app/src/test/java/com/thonyfd/financedashboard/data/models/LateFeeModelsTest.kt`
- Modify: `android/app/src/main/java/com/thonyfd/financedashboard/data/models/MonthlyControlModels.kt`
- Modify: `android/app/src/main/java/com/thonyfd/financedashboard/data/repository/MonthlyControlRepository.kt`

**Interfaces:**
- Produces:
  - `FullManualTransactionRow` gains `@SerialName("late_fee") val lateFee: Boolean = false`, `@SerialName("alert_days_before") val alertDaysBefore: Int = 7`.
  - `ManualTransactionInsert` gains the same two fields, both with `@EncodeDefault` (like `isPaid`), so every insert and update always sends them.
  - `@Serializable data class LateFeeAlertRow(val id: Long, val description: String, val amount: Double, @SerialName("due_date") val dueDate: String, @SerialName("days_until") val daysUntil: Int)`
  - `@Serializable data class SetLateFeeResult(val updated: Int, @SerialName("forward_missing_day") val forwardMissingDay: Int)`
  - Repository: `addTransaction(txn): Long` (insert with `select()`, returns the new id); `fetchLateFeeAlerts(): List<LateFeeAlertRow>` (`postgrest.rpc("get_late_fee_alerts")`, no parameters); `setLateFee(id: Long, lateFee: Boolean, alertDaysBefore: Int, applyForward: Boolean): SetLateFeeResult` (`postgrest.rpc("set_late_fee", buildJsonObject { p_id, p_late_fee, p_alert_days_before, p_apply_forward })`, first row); `copyFromPreviousMonth` passes `lateFee` and `alertDaysBefore` (and keeps everything it copies today).
  - `LateFeeRules.kt`: `data class LateFeeValues(val lateFee: Boolean, val alertDaysBefore: Int)`, `const val DEFAULT_ALERT_DAYS = 7`, `const val LATE_FEE_NEEDS_DAY = "Agrega el día de pago para activar alertas"`, `fun lateFeeLabel(daysUntil: Int): String`, `fun parseAlertDays(text: String): Int?`, `fun lateFeeChanged(saved: LateFeeValues?, next: LateFeeValues): Boolean`, `fun applyForwardDefault(next: LateFeeValues): Boolean`, `fun missingDayWarning(count: Int): String?`, `suspend fun saveWithLateFee(saveRow: suspend () -> Long, setLateFee: suspend (Long, LateFeeValues, Boolean) -> SetLateFeeResult, saved: LateFeeValues?, next: LateFeeValues, applyForward: Boolean): String?` (returns the warning). Same values and strings as the web (Task 4) and `lateFeeLabel` (Task 2).

- [ ] **Step 1: Copy local properties**: `cp /Users/thonyfd/projects/personal-dashboard/android/local.properties android/local.properties` (never commit it).

- [ ] **Step 2: Write the failing tests**: `LateFeeRulesTest` mirrors every case of the Task 2 `lateFeeLabel` test and the Task 4 rules tests, including the save-order test (record calls in a list, assert `["saveRow", "setLateFee"]`) and the skip test. `LateFeeModelsTest`:

```kotlin
@Test fun `update payload always carries the late-fee fields`() {
    val json = Json.encodeToString(ManualTransactionInsert(year = 2026, month = 12, description = "Tarjeta prueba", amount = 1.0))
    assertTrue(json.contains("\"late_fee\":false"))
    assertTrue(json.contains("\"alert_days_before\":7"))
}
@Test fun `row decodes without the new columns as unflagged`() { /* JSON without late_fee -> lateFee false, alertDaysBefore 7 */ }
@Test fun `alert row decodes the RPC shape`() { /* {"id":3,"description":"Tarjeta prueba","amount":250.0,"due_date":"2026-12-01","days_until":-2} */ }
```

- [ ] **Step 3: Run them to see them fail**: `cd android && JAVA_HOME=/Library/Java/JavaVirtualMachines/temurin-21.jdk/Contents/Home ~/.gradle/wrapper/dists/gradle-8.9-bin/*/gradle-8.9/bin/gradle :app:testDebugUnitTest --tests '*LateFee*'`. Expected: compilation FAIL.

- [ ] **Step 4: Implement** the Interfaces above.

- [ ] **Step 5: Run tests**: same command, then the full `:app:testDebugUnitTest`. Expected: BUILD SUCCESSFUL.

- [ ] **Step 6: Commit**: `git add android/app/src && git commit -m "feat(android): late-fee fields, RPCs and rules"`

### Task 8: Android push channel and routing

**Files:**
- Modify: `android/app/src/main/java/com/thonyfd/financedashboard/push/PushRouting.kt`
- Modify: `android/app/src/main/java/com/thonyfd/financedashboard/push/PushSetup.kt` (`createChannels`)
- Test: `android/app/src/test/java/com/thonyfd/financedashboard/push/PushRoutingTest.kt`

**Interfaces:**
- Produces: `const val CHANNEL_LATE_FEE = "late_fee_alerts"`, `const val TAG_LATE_FEE_REMINDER = "late-fee-reminder"`; `channelForTag(TAG_LATE_FEE_REMINDER) == CHANNEL_LATE_FEE`; `tabForPushTag(TAG_LATE_FEE_REMINDER) == AppTab.Control.ordinal`.

- [ ] **Step 1: Write the failing tests** in `PushRoutingTest`: `lateFeeReminderGoesToLateFeeChannel` and `lateFeeReminderOpensControl` with the values above; existing tests stay.

- [ ] **Step 2: Run them to see them fail**: gradle command from Task 7 with `--tests '*PushRoutingTest*'`. Expected: FAIL.

- [ ] **Step 3: Implement** the constants and mappings, and add the third channel in `createChannels` with the values from Global Constraints. Keep the comment that these ids are shared with `scripts/production/lib/push.ts`.

- [ ] **Step 4: Run tests**: same command. Expected: PASS.

- [ ] **Step 5: Commit**: `git add android/app/src && git commit -m "feat(android): Pagos con recargo channel and push routing"`

### Task 9: Android banner, dialog and row icon

**Files:**
- Modify: `android/app/src/main/java/com/thonyfd/financedashboard/ui/MonthlyControlScreen.kt`

**Interfaces:**
- Consumes: Task 7 repository and `LateFeeRules.kt`.

- [ ] **Step 1: Banner**: `var lateFeeAlerts by remember { mutableStateOf<List<LateFeeAlertRow>>(emptyList()) }`; `load()` also runs `runCatching { repo.fetchLateFeeAlerts() }` (failure: log and set empty, rest of the screen unaffected). First `LazyColumn` item, before `SummaryCards`, when the list is not empty: card "⚠️ Pagos con recargo", rows with `lateFeeLabel`, description, amount and "✓ Pagado" (`RED` when overdue, `ORANGE` otherwise). "✓ Pagado" uses `pendingPaid` to disable the row, calls `repo.togglePaid(id, true)` then `load()`; failure shows Toast "No se pudo marcar el pago".

- [ ] **Step 2: Dialog**: in `TransactionDialog`, after the paid toggle: Switch "Genera recargo"; when on, `OutlinedTextField` "Avisar días antes" (number keyboard) and, when `lateFeeChanged(saved, next)`, a Checkbox "Aplicar a meses siguientes" reset to `applyForwardDefault(next)` when the flag toggles. "Guardar" is disabled while the flag is on with no day or `parseAlertDays(...) == null`, and `LATE_FEE_NEEDS_DAY` shows under the switch when the day is empty. `ManualTransactionInsert` gets the form's `lateFee` / `alertDaysBefore`. `onSave` changes to `(ManualTransactionInsert, LateFeeValues, applyForward: Boolean) -> Unit`.

- [ ] **Step 3: Save sequence**: both dialog call sites use `saveWithLateFee` (`saveRow` = `repo.addTransaction(insert)` returning the id, or `repo.updateTransaction(txn.id, insert)` returning `txn.id`; `saved` = `null` on add, `LateFeeValues(txn.lateFee, txn.alertDaysBefore)` on edit). After success: existing Toast, then a second Toast with the warning when not null (`Toast.LENGTH_LONG`), then `load()`.

- [ ] **Step 4: Row icon**: `TransactionItem` shows a small warning icon next to the description when `txn.lateFee`, with content description "Genera recargo · avisa N días antes".

- [ ] **Step 5: Verify**: gradle `:app:testDebugUnitTest :app:assembleDebug` (same JAVA_HOME and gradle path as Task 7). Expected: BUILD SUCCESSFUL.

- [ ] **Step 6: Commit**: `git add android/app/src && git commit -m "feat(android): late-fee banner and form in Control"`

### Task 10: Rollout (every step needs the owner's OK at that moment)

- [ ] **Step 1: Whole-branch checks**: `npx vitest run` at the worktree root, `npm run build --workspace finance-agent-dashboard`, Android `:app:testDebugUnitTest :app:assembleDebug`. Expected: all green. `git diff origin/development --stat` shows no `index.html`, `local.properties`, dumps or real names.

- [ ] **Step 2: Apply the migration in prod** (owner OK): `supabase db query --linked -f supabase/migrations/20261204000001_late_fee_alerts.sql`; then `supabase migration repair --status applied 20261204000001`; then run `supabase/checks/late_fee_alerts_check.sql` the same way. Expected: only `=true` in the results message. Update memory `phase0-rls-applied.md` with the date.

- [ ] **Step 3: PR into `development`** (owner OK to push): `gh pr create --base development` with a body that lists the migration-first order and ends with the attribution lines. After merge, PR `development` into `main` (owner OK). The sender runs from `main`, so Step 2 must be done first.

- [ ] **Step 4: Web deploy from `main`** (owner OK): `npm run deploy:dashboard` from an up-to-date `main` checkout.

- [ ] **Step 5: Android install** (owner OK, phone connected): `npm run android:install`.

- [ ] **Step 6: Smoke check with the owner**: flag one real payment from the app with "Aplicar a meses siguientes"; banner shows it with the right label; next daily run sends the "⚠️ ... con recargo" push and the generic reminder no longer lists it. Actions log shows counts only.
