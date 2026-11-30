import type { SupabaseClient } from '@supabase/supabase-js';

/** One unpaid late-fee payment whose alert window is open today (Panama date). */
export interface LateFeeAlert {
  id: number;
  description: string;
  amount: number;
  /** YYYY-MM-DD */
  dueDate: string;
  /** Days from today to the due date; negative when overdue. */
  daysUntil: number;
}

export interface SetLateFeeInput {
  id: number;
  lateFee: boolean;
  alertDaysBefore: number;
  /** Also write the values to later months with the same description. */
  applyForward: boolean;
}

export interface SetLateFeeResult {
  /** Rows updated, the source row included. */
  updated: number;
  /** Later unpaid rows now flagged that have no valid payment day, so never alert. */
  forwardMissingDay: number;
}

/** Spanish label for a late-fee alert, shared by the push, the web and Android (twin in Kotlin). */
export function lateFeeLabel(daysUntil: number): string {
  if (daysUntil < -1) return `VENCIDO hace ${-daysUntil} días`;
  if (daysUntil === -1) return 'VENCIDO ayer';
  if (daysUntil === 0) return 'Hoy';
  if (daysUntil === 1) return 'Mañana';
  return `En ${daysUntil} días`;
}

/** Today's late-fee alerts. The database picks today in America/Panama. */
export async function getLateFeeAlerts(client: SupabaseClient): Promise<LateFeeAlert[]> {
  const { data, error } = await client.rpc('get_late_fee_alerts');
  if (error) throw error;
  return ((data ?? []) as any[]).map(r => ({
    id: Number(r.id),
    description: r.description,
    amount: Number(r.amount),
    dueDate: r.due_date,
    daysUntil: Number(r.days_until),
  }));
}

/** Writes the late-fee flag and days, optionally to later months (never changes the day). */
export async function setLateFee(
  client: SupabaseClient,
  input: SetLateFeeInput,
): Promise<SetLateFeeResult> {
  const { data, error } = await client.rpc('set_late_fee', {
    p_id: input.id,
    p_late_fee: input.lateFee,
    p_alert_days_before: input.alertDaysBefore,
    p_apply_forward: input.applyForward,
  });
  if (error) throw error;
  const row = ((data ?? []) as any[])[0] ?? {};
  return {
    updated: Number(row.updated ?? 0),
    forwardMissingDay: Number(row.forward_missing_day ?? 0),
  };
}
