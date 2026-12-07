import {
  lateFeeChanged,
  lateFeeFormError,
  lateFeeFormValues,
  toggleLateFee,
  type LateFeeFormState,
  type LateFeeValues,
} from '../lib/late-fee'

interface LateFeeFieldsProps {
  /** Payment day field text of the same form. */
  day: string
  /** Saved values of the row being edited, null on create. */
  saved: LateFeeValues | null
  state: LateFeeFormState
  onChange(state: LateFeeFormState): void
  compact?: boolean
}

/** "Genera recargo", "Avisar días antes" and "Aplicar a meses siguientes". */
export function LateFeeFields({ day, saved, state, onChange, compact = false }: LateFeeFieldsProps) {
  const showApplyForward = lateFeeChanged(saved, lateFeeFormValues(state, saved))
  const error = lateFeeFormError(state, day)

  return (
    <div className={`late-fee-fields${compact ? ' is-compact' : ''}`}>
      <label className="late-fee-check">
        <input
          type="checkbox"
          checked={state.lateFee}
          onChange={(e) => onChange(toggleLateFee(state, e.target.checked))}
        />
        <span>Genera recargo</span>
      </label>

      {state.lateFee && (
        <label className="late-fee-days">
          <span>Avisar días antes</span>
          <input
            type="number"
            min="1"
            max="31"
            step="1"
            inputMode="numeric"
            value={state.daysText}
            onChange={(e) => onChange({ ...state, daysText: e.target.value })}
          />
        </label>
      )}

      {showApplyForward && (
        <label className="late-fee-check">
          <input
            type="checkbox"
            checked={state.applyForward}
            onChange={(e) => onChange({ ...state, applyForward: e.target.checked })}
          />
          <span>Aplicar a meses siguientes</span>
        </label>
      )}

      {error && <p className="late-fee-error" role="alert">{error}</p>}
    </div>
  )
}
