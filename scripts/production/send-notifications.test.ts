import { describe, expect, it, vi } from 'vitest';
import type { LateFeeAlert, PendingPayment } from '@personal-dashboard/supabase-queries';
import { runNotifications, type NotificationDeps } from './send-notifications';

// Made-up names and amounts only.
const pending: PendingPayment = {
  id: 1, description: 'Internet prueba', amount: 30, due_date: '2026-12-02', days_ahead: 1,
};
const lateFee: LateFeeAlert = {
  id: 2, description: 'Tarjeta prueba', amount: 250, dueDate: '2026-12-01', daysUntil: -2,
};

function deps(overrides: Partial<NotificationDeps> = {}): NotificationDeps {
  return {
    fetchPending: vi.fn(async () => []),
    fetchLateFee: vi.fn(async () => []),
    push: vi.fn(async () => ({ sent: 1, failed: 0, deactivated: 0 })),
    ...overrides,
  };
}

describe('runNotifications', () => {
  it('sends the late-fee push with its tag, channel and link', async () => {
    const d = deps({ fetchLateFee: vi.fn(async () => [lateFee]) });

    const result = await runNotifications(d);

    expect(result.failed).toBe(false);
    expect(d.push).toHaveBeenCalledTimes(1);
    expect(d.push).toHaveBeenCalledWith(expect.objectContaining({
      title: '⚠️ 1 pago con recargo (1 vencido)',
      tag: 'late-fee-reminder',
      channel: 'late_fee_alerts',
      requireInteraction: true,
      link: expect.stringMatching(/\/monthly-control$/),
    }));
  });

  it('keeps the generic reminder payload', async () => {
    const d = deps({ fetchPending: vi.fn(async () => [pending]) });

    await runNotifications(d);

    expect(d.push).toHaveBeenCalledTimes(1);
    expect(d.push).toHaveBeenCalledWith(expect.objectContaining({
      title: '💰 1 pago pendiente',
      tag: 'payment-reminder',
      channel: 'payment_reminders',
      requireInteraction: true,
      link: expect.stringMatching(/\/monthly-control$/),
    }));
  });

  it('sends both pushes when both lists have rows', async () => {
    const d = deps({ fetchPending: vi.fn(async () => [pending]), fetchLateFee: vi.fn(async () => [lateFee]) });

    await runNotifications(d);

    const tags = (d.push as ReturnType<typeof vi.fn>).mock.calls.map(c => c[0].tag);
    expect(tags.sort()).toEqual(['late-fee-reminder', 'payment-reminder']);
  });

  it('skips each push when its list is empty', async () => {
    const d = deps();

    const result = await runNotifications(d);

    expect(d.push).not.toHaveBeenCalled();
    expect(result.failed).toBe(false);
  });

  it('a failing generic block does not stop the late-fee push', async () => {
    const d = deps({
      fetchPending: vi.fn(async () => { throw new Error('boom'); }),
      fetchLateFee: vi.fn(async () => [lateFee]),
    });

    const result = await runNotifications(d);

    expect(d.push).toHaveBeenCalledTimes(1);
    expect(d.push).toHaveBeenCalledWith(expect.objectContaining({ tag: 'late-fee-reminder' }));
    expect(result.failed).toBe(true);
  });

  it('a failing late-fee block does not stop the generic push', async () => {
    const d = deps({
      fetchPending: vi.fn(async () => [pending]),
      fetchLateFee: vi.fn(async () => { throw new Error('boom'); }),
    });

    const result = await runNotifications(d);

    expect(d.push).toHaveBeenCalledTimes(1);
    expect(d.push).toHaveBeenCalledWith(expect.objectContaining({ tag: 'payment-reminder' }));
    expect(result.failed).toBe(true);
  });
});
