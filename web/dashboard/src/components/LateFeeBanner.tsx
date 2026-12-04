import { formatUsd, lateFeeLabel, type LateFeeAlert } from '@personal-dashboard/supabase-queries'

interface LateFeeBannerProps {
  alerts: LateFeeAlert[]
  payingId: number | null
  onPaid(id: number): void
}

/** Today's late-fee alerts, whatever month is on screen. Hidden when empty. */
export function LateFeeBanner({ alerts, payingId, onPaid }: LateFeeBannerProps) {
  if (alerts.length === 0) return null

  return (
    <section className="late-fee-banner card" aria-label="Pagos con recargo">
      <h2 className="late-fee-banner-title">⚠️ Pagos con recargo</h2>
      <ul className="late-fee-banner-list">
        {alerts.map(alert => {
          const overdue = alert.daysUntil < 0
          return (
            <li
              key={alert.id}
              className={`late-fee-banner-row ${overdue ? 'is-overdue' : 'is-upcoming'}`}
            >
              <span className="late-fee-banner-label">{lateFeeLabel(alert.daysUntil)}</span>
              <span className="late-fee-banner-desc">{alert.description}</span>
              <span className="late-fee-banner-amount">{formatUsd(alert.amount)}</span>
              <button
                type="button"
                className="late-fee-banner-paid"
                disabled={payingId === alert.id}
                onClick={() => onPaid(alert.id)}
              >
                ✓ Pagado
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
