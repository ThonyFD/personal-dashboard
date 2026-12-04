/**
 * Form rules for "Genera recargo" in Control Mensual. Pure so they are tested
 * without React; the Android twin lives in ui/LateFeeRules.kt with the same
 * values and copy.
 */

import type { SetLateFeeInput, SetLateFeeResult } from '@personal-dashboard/supabase-queries';

export interface LateFeeValues {
  lateFee: boolean;
  alertDaysBefore: number;
}

export const DEFAULT_ALERT_DAYS = 7;
export const LATE_FEE_NEEDS_DAY = 'Agrega el día de pago para activar alertas';

/** Whole number of days from 1 to 31, otherwise null. */
export function parseAlertDays(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const days = Number(trimmed);
  return days >= 1 && days <= 31 ? days : null;
}

/**
 * Whether the save must call set_late_fee: on create (`saved` null) only when
 * the flag is on; on edit when the flag or the days differ from the saved row.
 */
export function lateFeeChanged(saved: LateFeeValues | null, next: LateFeeValues): boolean {
  if (saved === null) return next.lateFee;
  return saved.lateFee !== next.lateFee || saved.alertDaysBefore !== next.alertDaysBefore;
}

/**
 * Default of "Aplicar a meses siguientes": checked when the result is flag on,
 * unchecked when turning the flag off (stopping later alerts is explicit).
 */
export function applyForwardDefault(next: LateFeeValues): boolean {
  return next.lateFee;
}

export function missingDayWarning(count: number): string | null {
  if (count <= 0) return null;
  if (count === 1) return '1 mes siguiente no tiene día de pago y no avisará';
  return `${count} meses siguientes no tienen día de pago y no avisarán`;
}

/**
 * Saves the row first, then set_late_fee when the late-fee values changed, so a
 * description edited in the same save propagates by its new text.
 */
export async function saveWithLateFee(
  deps: {
    saveRow(): Promise<number>;
    setLateFee(input: SetLateFeeInput): Promise<SetLateFeeResult>;
  },
  saved: LateFeeValues | null,
  next: LateFeeValues,
  applyForward: boolean,
): Promise<{ id: number; warning: string | null }> {
  const id = await deps.saveRow();
  if (!lateFeeChanged(saved, next)) return { id, warning: null };

  const result = await deps.setLateFee({
    id,
    lateFee: next.lateFee,
    alertDaysBefore: next.alertDaysBefore,
    applyForward,
  });
  return { id, warning: next.lateFee ? missingDayWarning(result.forwardMissingDay) : null };
}

export const LATE_FEE_DAYS_RANGE = 'Avisar días antes debe ser de 1 a 31';

/** What the "Genera recargo" fields hold while the owner edits them. */
export interface LateFeeFormState {
  lateFee: boolean;
  /** Raw text of "Avisar días antes", so it can be empty while typing. */
  daysText: string;
  /** "Aplicar a meses siguientes". */
  applyForward: boolean;
}

export function initialLateFeeForm(saved: LateFeeValues | null): LateFeeFormState {
  const values = saved ?? { lateFee: false, alertDaysBefore: DEFAULT_ALERT_DAYS };
  return {
    lateFee: values.lateFee,
    daysText: String(values.alertDaysBefore),
    applyForward: applyForwardDefault(values),
  };
}

/** Flips the flag and resets "Aplicar a meses siguientes" to its default. */
export function toggleLateFee(state: LateFeeFormState, lateFee: boolean): LateFeeFormState {
  return { ...state, lateFee, applyForward: applyForwardDefault({ lateFee, alertDaysBefore: DEFAULT_ALERT_DAYS }) };
}

/** Values to save; invalid days text keeps the saved days (or 7). */
export function lateFeeFormValues(state: LateFeeFormState, saved: LateFeeValues | null): LateFeeValues {
  return {
    lateFee: state.lateFee,
    alertDaysBefore: parseAlertDays(state.daysText) ?? saved?.alertDaysBefore ?? DEFAULT_ALERT_DAYS,
  };
}

/** Why the form cannot save the flag yet, or null. `day` is the payment day field text. */
export function lateFeeFormError(state: LateFeeFormState, day: string): string | null {
  if (!state.lateFee) return null;
  if (parseAlertDays(day) === null) return LATE_FEE_NEEDS_DAY;
  if (parseAlertDays(state.daysText) === null) return LATE_FEE_DAYS_RANGE;
  return null;
}
