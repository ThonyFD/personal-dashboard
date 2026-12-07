import { describe, expect, it } from 'vitest';
import type { LateFeeAlert } from '@personal-dashboard/supabase-queries';
import { buildLateFeeNotification } from './late-fee-text';

// Made-up names and amounts only. dueDate does not affect the text.
function a(overrides: Partial<LateFeeAlert> = {}): LateFeeAlert {
  return { id: 1, description: 'Tarjeta prueba', amount: 100, dueDate: '2026-12-01', daysUntil: 2, ...overrides };
}

describe('buildLateFeeNotification', () => {
  it('singular title without overdue', () => {
    expect(buildLateFeeNotification([a({ daysUntil: 1, description: 'Luz prueba', amount: 48.3 })]))
      .toEqual({ title: '⚠️ 1 pago con recargo', body: 'Mañana: Luz prueba  $48.30\nToca para ver detalles' });
  });

  it('plural title with overdue count', () => {
    const three = buildLateFeeNotification([
      a({ id: 1, daysUntil: -2, description: 'Gas prueba', amount: 15 }),
      a({ id: 2, daysUntil: -1, description: 'Agua prueba', amount: 20 }),
      a({ id: 3, daysUntil: 3, description: 'Tarjeta prueba', amount: 1250 }),
    ]);
    expect(three.title).toBe('⚠️ 3 pagos con recargo (2 vencidos)');
    expect(three.body).toBe(
      'VENCIDO hace 2 días: Gas prueba  $15.00\n'
      + 'VENCIDO ayer: Agua prueba  $20.00\n'
      + 'En 3 días: Tarjeta prueba  $1,250.00\n'
      + 'Toca para ver detalles',
    );

    const two = buildLateFeeNotification([a({ id: 1, daysUntil: -3 }), a({ id: 2, daysUntil: 0 })]);
    expect(two.title).toBe('⚠️ 2 pagos con recargo (1 vencido)');
  });

  it('caps the list at 5 lines and adds y N más', () => {
    const alerts = Array.from({ length: 7 }, (_, i) => a({ id: i + 1, daysUntil: i, description: `Pago prueba ${i + 1}` }));
    const lines = buildLateFeeNotification(alerts).body.split('\n');
    expect(lines).toHaveLength(7);
    expect(lines[0]).toBe('Hoy: Pago prueba 1  $100.00');
    expect(lines[4]).toBe('En 4 días: Pago prueba 5  $100.00');
    expect(lines[5]).toBe('y 2 más');
    expect(lines[6]).toBe('Toca para ver detalles');
  });

  it('exactly 5 alerts has no y N más line', () => {
    const alerts = Array.from({ length: 5 }, (_, i) => a({ id: i + 1, daysUntil: i + 2 }));
    expect(buildLateFeeNotification(alerts).body).not.toContain('más');
  });
});
