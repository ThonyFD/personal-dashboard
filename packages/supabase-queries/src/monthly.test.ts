import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createManualTransaction,
  fetchManualTransactions,
  updateManualTransaction,
} from './monthly.js';

// Fake PostgREST builder: every filter returns itself, awaiting it yields
// `result`. insert/update record their payload.
function fakeClient(result: { data: unknown; error: unknown }) {
  const payloads: { insert?: Record<string, unknown>; update?: Record<string, unknown> } = {};
  const builder: any = {
    select: () => builder,
    eq: () => builder,
    order: () => builder,
    single: () => builder,
    insert: (p: Record<string, unknown>) => { payloads.insert = p; return builder; },
    update: (p: Record<string, unknown>) => { payloads.update = p; return builder; },
    then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
      Promise.resolve(result).then(resolve, reject),
  };
  const client = { from: () => builder } as unknown as SupabaseClient;
  return { client, payloads };
}

const baseRow = {
  id: 4, year: 2026, month: 12, day: 15, description: 'Tarjeta prueba', amount: '250.00',
  transaction_type: 'Deuda', payment_method: null, is_paid: false, notes: null,
  merchant_id: null, category_id: null,
};

describe('manual transaction late-fee fields', () => {
  it('fetch maps late_fee and alert_days_before', async () => {
    const { client } = fakeClient({
      data: [{ ...baseRow, late_fee: true, alert_days_before: 10 }],
      error: null,
    });

    const [txn] = await fetchManualTransactions(client, 2026, 12);

    expect(txn.lateFee).toBe(true);
    expect(txn.alertDaysBefore).toBe(10);
  });

  it('fetch treats rows without the new columns as unflagged with 7 days', async () => {
    const { client } = fakeClient({ data: [baseRow], error: null });

    const [txn] = await fetchManualTransactions(client, 2026, 12);

    expect(txn.lateFee).toBe(false);
    expect(txn.alertDaysBefore).toBe(7);
  });

  it('create defaults to false and 7 when absent', async () => {
    const { client, payloads } = fakeClient({ data: { id: 11 }, error: null });

    const id = await createManualTransaction(client, {
      year: 2026, month: 12, day: 15, description: 'Luz prueba', amount: 48.3, isPaid: false,
    });

    expect(id).toBe(11);
    expect(payloads.insert).toMatchObject({ late_fee: false, alert_days_before: 7 });
  });

  it('create sends the given late-fee values', async () => {
    const { client, payloads } = fakeClient({ data: { id: 12 }, error: null });

    await createManualTransaction(client, {
      year: 2026, month: 12, day: 15, description: 'Luz prueba', amount: 48.3, isPaid: false,
      lateFee: true, alertDaysBefore: 3,
    });

    expect(payloads.insert).toMatchObject({ late_fee: true, alert_days_before: 3 });
  });

  it('update only patches late-fee fields when given', async () => {
    const first = fakeClient({ data: null, error: null });
    await updateManualTransaction(first.client, 4, { amount: 5 });
    expect(first.payloads.update).not.toHaveProperty('late_fee');
    expect(first.payloads.update).not.toHaveProperty('alert_days_before');

    const second = fakeClient({ data: null, error: null });
    await updateManualTransaction(second.client, 4, { lateFee: true, alertDaysBefore: 3 });
    expect(second.payloads.update).toMatchObject({ late_fee: true, alert_days_before: 3 });
  });
});
