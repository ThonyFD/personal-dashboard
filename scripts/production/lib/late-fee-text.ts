/**
 * Text of the daily late-fee push. Pure, so it is tested without Firebase.
 * The push names payments and amounts; it only goes to the owner's devices.
 * Never log its title or body (public Actions logs).
 */

import { formatUsd, lateFeeLabel, type LateFeeAlert } from '@personal-dashboard/supabase-queries';

const MAX_LINES = 5;

export function buildLateFeeNotification(alerts: LateFeeAlert[]): { title: string; body: string } {
  const count = alerts.length;
  const overdue = alerts.filter(a => a.daysUntil < 0).length;

  let title = `⚠️ ${count} ${count === 1 ? 'pago' : 'pagos'} con recargo`;
  if (overdue > 0) title += ` (${overdue} ${overdue === 1 ? 'vencido' : 'vencidos'})`;

  const lines = alerts
    .slice(0, MAX_LINES)
    .map(a => `${lateFeeLabel(a.daysUntil)}: ${a.description}  ${formatUsd(a.amount)}`);
  if (count > MAX_LINES) lines.push(`y ${count - MAX_LINES} más`);
  lines.push('Toca para ver detalles');

  return { title, body: lines.join('\n') };
}
