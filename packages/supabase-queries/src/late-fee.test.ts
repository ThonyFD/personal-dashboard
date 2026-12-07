import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getLateFeeAlerts, lateFeeLabel, setLateFee } from './late-fee.js';

function rpcClient(data: unknown, error: unknown = null) {
  const calls: Array<{ name: string; args: unknown; argCount: number }> = [];
  const client = {
    rpc: async (...callArgs: unknown[]) => {
      calls.push({ name: callArgs[0] as string, args: callArgs[1], argCount: callArgs.length });
      return { data, error };
    },
  } as unknown as SupabaseClient;
  return { client, calls };
}

describe('lateFeeLabel', () => {
  it('names overdue, today, tomorrow and later days', () => {
    expect(lateFeeLabel(-5)).toBe('VENCIDO hace 5 días');
    expect(lateFeeLabel(-2)).toBe('VENCIDO hace 2 días');
    expect(lateFeeLabel(-1)).toBe('VENCIDO ayer');
    expect(lateFeeLabel(0)).toBe('Hoy');
    expect(lateFeeLabel(1)).toBe('Mañana');
    expect(lateFeeLabel(6)).toBe('En 6 días');
  });
});

describe('getLateFeeAlerts', () => {
  it('calls get_late_fee_alerts with no arguments and maps numeric strings', async () => {
    const { client, calls } = rpcClient([
      { id: 3, description: 'Tarjeta prueba', amount: '250.00', due_date: '2026-12-01', days_until: -2 },
    ]);

    const alerts = await getLateFeeAlerts(client);

    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe('get_late_fee_alerts');
    expect(calls[0].argCount).toBe(1);
    expect(alerts).toEqual([
      { id: 3, description: 'Tarjeta prueba', amount: 250, dueDate: '2026-12-01', daysUntil: -2 },
    ]);
  });

  it('returns an empty list when the RPC returns null data', async () => {
    const { client } = rpcClient(null);
    expect(await getLateFeeAlerts(client)).toEqual([]);
  });

  it('throws the RPC error', async () => {
    const error = { code: '42501', message: 'permission denied' };
    const { client } = rpcClient(null, error);
    await expect(getLateFeeAlerts(client)).rejects.toBe(error);
  });
});

describe('setLateFee', () => {
  it('sends snake_case arguments and maps the single result row', async () => {
    const { client, calls } = rpcClient([{ updated: 3, forward_missing_day: 1 }]);

    const result = await setLateFee(client, { id: 9, lateFee: true, alertDaysBefore: 10, applyForward: true });

    expect(calls[0].name).toBe('set_late_fee');
    expect(calls[0].args).toEqual({ p_id: 9, p_late_fee: true, p_alert_days_before: 10, p_apply_forward: true });
    expect(result).toEqual({ updated: 3, forwardMissingDay: 1 });
  });

  it('throws the RPC error', async () => {
    const error = { code: 'P0002', message: 'manual transaction 9 not found' };
    const { client } = rpcClient(null, error);
    await expect(
      setLateFee(client, { id: 9, lateFee: true, alertDaysBefore: 7, applyForward: false }),
    ).rejects.toBe(error);
  });
});
