import { describe, expect, it } from 'vitest';
import type { SetLateFeeInput, SetLateFeeResult } from '@personal-dashboard/supabase-queries';
import {
  DEFAULT_ALERT_DAYS,
  LATE_FEE_DAYS_RANGE,
  LATE_FEE_NEEDS_DAY,
  applyForwardDefault,
  initialLateFeeForm,
  lateFeeChanged,
  lateFeeFormError,
  lateFeeFormValues,
  missingDayWarning,
  parseAlertDays,
  saveWithLateFee,
  toggleLateFee,
} from './late-fee';

describe('late-fee constants', () => {
  it('uses 7 days by default and the exact missing-day copy', () => {
    expect(DEFAULT_ALERT_DAYS).toBe(7);
    expect(LATE_FEE_NEEDS_DAY).toBe('Agrega el día de pago para activar alertas');
  });
});

describe('parseAlertDays', () => {
  it('accepts 1..31 integers only', () => {
    expect(parseAlertDays('7')).toBe(7);
    expect(parseAlertDays('1')).toBe(1);
    expect(parseAlertDays('31')).toBe(31);
    expect(parseAlertDays(' 10 ')).toBe(10);
    expect(parseAlertDays('0')).toBeNull();
    expect(parseAlertDays('32')).toBeNull();
    expect(parseAlertDays('-3')).toBeNull();
    expect(parseAlertDays('2.5')).toBeNull();
    expect(parseAlertDays('7a')).toBeNull();
    expect(parseAlertDays('')).toBeNull();
  });
});

describe('lateFeeChanged', () => {
  it('on create only counts a flag that is on', () => {
    expect(lateFeeChanged(null, { lateFee: false, alertDaysBefore: 7 })).toBe(false);
    expect(lateFeeChanged(null, { lateFee: true, alertDaysBefore: 7 })).toBe(true);
  });

  it('on edit counts a change of either field', () => {
    expect(lateFeeChanged({ lateFee: true, alertDaysBefore: 7 }, { lateFee: true, alertDaysBefore: 10 })).toBe(true);
    expect(lateFeeChanged({ lateFee: true, alertDaysBefore: 7 }, { lateFee: false, alertDaysBefore: 7 })).toBe(true);
    expect(lateFeeChanged({ lateFee: true, alertDaysBefore: 7 }, { lateFee: true, alertDaysBefore: 7 })).toBe(false);
  });
});

describe('applyForwardDefault', () => {
  it('is checked when the result is on, unchecked when turning off', () => {
    expect(applyForwardDefault({ lateFee: true, alertDaysBefore: 7 })).toBe(true);
    expect(applyForwardDefault({ lateFee: false, alertDaysBefore: 7 })).toBe(false);
  });
});

describe('missingDayWarning', () => {
  it('is null for zero and uses singular and plural copy', () => {
    expect(missingDayWarning(0)).toBeNull();
    expect(missingDayWarning(1)).toBe('1 mes siguiente no tiene día de pago y no avisará');
    expect(missingDayWarning(3)).toBe('3 meses siguientes no tienen día de pago y no avisarán');
  });
});

describe('saveWithLateFee', () => {
  function recorder(result: SetLateFeeResult = { updated: 1, forwardMissingDay: 0 }) {
    const calls: string[] = [];
    const inputs: SetLateFeeInput[] = [];
    return {
      calls,
      inputs,
      deps: {
        saveRow: async () => { calls.push('saveRow'); return 9; },
        setLateFee: async (input: SetLateFeeInput) => { calls.push('setLateFee'); inputs.push(input); return result; },
      },
    };
  }

  it('saves the row before set_late_fee', async () => {
    const r = recorder({ updated: 3, forwardMissingDay: 1 });

    const out = await saveWithLateFee(
      r.deps,
      { lateFee: false, alertDaysBefore: 7 },
      { lateFee: true, alertDaysBefore: 10 },
      true,
    );

    expect(r.calls).toEqual(['saveRow', 'setLateFee']);
    expect(r.inputs).toEqual([{ id: 9, lateFee: true, alertDaysBefore: 10, applyForward: true }]);
    expect(out).toEqual({ id: 9, warning: '1 mes siguiente no tiene día de pago y no avisará' });
  });

  it('runs set_late_fee on create with the flag on', async () => {
    const r = recorder();

    const out = await saveWithLateFee(r.deps, null, { lateFee: true, alertDaysBefore: 7 }, false);

    expect(r.calls).toEqual(['saveRow', 'setLateFee']);
    expect(r.inputs[0]).toEqual({ id: 9, lateFee: true, alertDaysBefore: 7, applyForward: false });
    expect(out.warning).toBeNull();
  });

  it('skips set_late_fee when nothing changed', async () => {
    const r = recorder();

    const out = await saveWithLateFee(
      r.deps,
      { lateFee: true, alertDaysBefore: 7 },
      { lateFee: true, alertDaysBefore: 7 },
      true,
    );

    expect(r.calls).toEqual(['saveRow']);
    expect(out).toEqual({ id: 9, warning: null });
  });

  it('does not call set_late_fee when the row save fails', async () => {
    const calls: string[] = [];
    const failing = {
      saveRow: async () => { calls.push('saveRow'); throw new Error('save failed'); },
      setLateFee: async () => { calls.push('setLateFee'); return { updated: 1, forwardMissingDay: 0 }; },
    };

    await expect(
      saveWithLateFee(failing, null, { lateFee: true, alertDaysBefore: 7 }, true),
    ).rejects.toThrow('save failed');
    expect(calls).toEqual(['saveRow']);
  });
});

describe('late-fee form state', () => {
  it('starts from the saved row, or unflagged with 7 days on create', () => {
    expect(initialLateFeeForm(null)).toEqual({ lateFee: false, daysText: '7', applyForward: false });
    expect(initialLateFeeForm({ lateFee: true, alertDaysBefore: 10 }))
      .toEqual({ lateFee: true, daysText: '10', applyForward: true });
  });

  it('resets Aplicar a meses siguientes each time the flag toggles', () => {
    const on = toggleLateFee({ lateFee: false, daysText: '7', applyForward: false }, true);
    expect(on).toEqual({ lateFee: true, daysText: '7', applyForward: true });
    const off = toggleLateFee({ ...on, applyForward: true }, false);
    expect(off).toEqual({ lateFee: false, daysText: '7', applyForward: false });
  });

  it('values fall back to the saved days when the text is not valid', () => {
    expect(lateFeeFormValues({ lateFee: true, daysText: '12', applyForward: true }, null))
      .toEqual({ lateFee: true, alertDaysBefore: 12 });
    expect(lateFeeFormValues({ lateFee: false, daysText: '', applyForward: false }, { lateFee: true, alertDaysBefore: 5 }))
      .toEqual({ lateFee: false, alertDaysBefore: 5 });
    expect(lateFeeFormValues({ lateFee: false, daysText: 'x', applyForward: false }, null))
      .toEqual({ lateFee: false, alertDaysBefore: 7 });
  });

  it('blocks saving a flag without a valid payment day or days', () => {
    expect(lateFeeFormError({ lateFee: false, daysText: '', applyForward: false }, '')).toBeNull();
    expect(lateFeeFormError({ lateFee: true, daysText: '7', applyForward: true }, '15')).toBeNull();
    expect(lateFeeFormError({ lateFee: true, daysText: '7', applyForward: true }, '')).toBe(LATE_FEE_NEEDS_DAY);
    expect(lateFeeFormError({ lateFee: true, daysText: '7', applyForward: true }, '  ')).toBe(LATE_FEE_NEEDS_DAY);
    expect(lateFeeFormError({ lateFee: true, daysText: '7', applyForward: true }, '45')).toBe(LATE_FEE_NEEDS_DAY);
    expect(lateFeeFormError({ lateFee: true, daysText: '0', applyForward: true }, '15')).toBe(LATE_FEE_DAYS_RANGE);
    expect(LATE_FEE_DAYS_RANGE).toBe('Avisar días antes debe ser de 1 a 31');
  });
});
