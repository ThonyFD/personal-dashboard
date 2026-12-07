#!/usr/bin/env tsx
/**
 * Send FCM push notifications for pending payments.
 * Run daily via GitHub Actions (same schedule as sync).
 *
 * Two independent pushes, each in its own try/catch so one failing never skips
 * the other; the script exits 1 at the end if either failed:
 *   - generic reminder: unpaid rows due in the next 4 days (tag payment-reminder)
 *   - late-fee reminder: rows flagged "Genera recargo" whose alert window is
 *     open, overdue ones included until paid (tag late-fee-reminder)
 *
 * Env vars required:
 *   GOOGLE_CLOUD_PROJECT : GCP project ID (for Firebase Admin SDK)
 *   FIREBASE_ACCESS_TOKEN: OAuth access token from google-github-actions/auth
 *   SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 */

import { createClient } from '@supabase/supabase-js';
import { fileURLToPath } from 'url';
import {
  getLateFeeAlerts,
  getPendingPaymentsNextDays,
  type LateFeeAlert,
  type PendingPayment,
} from '@personal-dashboard/supabase-queries';
import { DASHBOARD_URL, sendPushToActiveSubscriptions, type PushPayload, type PushResult } from './lib/push';
import { buildLateFeeNotification } from './lib/late-fee-text';

export interface NotificationDeps {
  fetchPending(): Promise<PendingPayment[]>;
  fetchLateFee(): Promise<LateFeeAlert[]>;
  push(p: PushPayload): Promise<PushResult>;
}

function buildNotificationText(payments: PendingPayment[]): { title: string; body: string } {
  const totalAmount = payments.reduce((s, p) => s + p.amount, 0);
  const title = `💰 ${payments.length} pago${payments.length > 1 ? 's' : ''} pendiente${payments.length > 1 ? 's' : ''}`;

  const byDay = new Map<number, PendingPayment[]>();
  for (const p of payments) {
    const list = byDay.get(p.days_ahead) ?? [];
    list.push(p);
    byDay.set(p.days_ahead, list);
  }

  let body = `Total: $${totalAmount.toFixed(2)}\n\n`;
  for (const [daysAhead, group] of [...byDay.entries()].sort((a, b) => a[0] - b[0])) {
    const label = daysAhead === 0 ? 'Hoy' : daysAhead === 1 ? 'Mañana'
      : new Date(group[0].due_date).toLocaleDateString('es-PA', { month: 'short', day: 'numeric' });
    const dayTotal = group.reduce((s, p) => s + p.amount, 0);
    body += `${label}: ${group.length} pago${group.length > 1 ? 's' : ''} ($${dayTotal.toFixed(2)})\n`;
  }
  body += '\nToca para ver detalles';

  return { title, body };
}

// Counts only in every log line: these logs are public (public repo), so no
// emails, descriptions or amounts.

async function sendGenericReminder(deps: NotificationDeps): Promise<void> {
  const payments = await deps.fetchPending();
  if (payments.length === 0) {
    console.log('✓ No pending payments, nothing to notify');
    return;
  }

  const { title, body } = buildNotificationText(payments);
  const result = await deps.push({
    title,
    body,
    tag: 'payment-reminder',
    link: `${DASHBOARD_URL}/monthly-control`,
    channel: 'payment_reminders',
    requireInteraction: true,
  });
  console.log(`✅ Payment reminder. sent: ${result.sent}, failed: ${result.failed}, deactivated: ${result.deactivated}, payments: ${payments.length}`);
}

async function sendLateFeeReminder(deps: NotificationDeps): Promise<void> {
  const alerts = await deps.fetchLateFee();
  const overdue = alerts.filter(a => a.daysUntil < 0).length;
  if (alerts.length === 0) {
    console.log('✓ No late-fee alerts, nothing to notify');
    return;
  }

  const { title, body } = buildLateFeeNotification(alerts);
  const result = await deps.push({
    title,
    body,
    tag: 'late-fee-reminder',
    link: `${DASHBOARD_URL}/monthly-control`,
    channel: 'late_fee_alerts',
    requireInteraction: true,
  });
  console.log(`✅ Late-fee reminder. late-fee alerts: ${alerts.length}, overdue: ${overdue}, sent: ${result.sent}, failed: ${result.failed}, deactivated: ${result.deactivated}`);
}

export async function runNotifications(deps: NotificationDeps): Promise<{ failed: boolean }> {
  console.log('🔔 Sending payment notifications...');
  let failed = false;

  try {
    await sendGenericReminder(deps);
  } catch (err) {
    failed = true;
    console.error('❌ Payment reminder failed:', err);
  }

  try {
    await sendLateFeeReminder(deps);
  } catch (err) {
    failed = true;
    console.error('❌ Late-fee reminder failed:', err);
  }

  return { failed };
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const supabase = createClient(
    process.env.SUPABASE_URL ?? '',
    process.env.SUPABASE_SERVICE_ROLE_KEY ?? '',
    { auth: { persistSession: false } },
  );
  runNotifications({
    fetchPending: () => getPendingPaymentsNextDays(supabase, 4),
    fetchLateFee: () => getLateFeeAlerts(supabase),
    push: (payload) => sendPushToActiveSubscriptions(supabase, payload),
  })
    .then(({ failed }) => {
      if (failed) process.exit(1);
    })
    .catch((err) => {
      console.error('❌ Fatal error:', err);
      process.exit(1);
    });
}
