import type { CSSProperties } from 'react'
import { formatUsd } from '@personal-dashboard/supabase-queries'
import type { LoanStatus } from '../../api/net-worth-client'
import { loanBadge, loanProgress } from '../../lib/net-worth-view'
import { formatDay, formatMonth, formatPct, TONE_COLOR } from './loan-format'
import LoanDetail from './LoanDetail'

interface LoanCardProps {
  loan: LoanStatus
  expanded: boolean
  onToggle: () => void
}

export default function LoanCard({ loan, expanded, onToggle }: LoanCardProps) {
  const badge = loanBadge(loan)
  const progress = loanProgress(loan)
  const amortizing = loan.rateBasis === 'nominal' || loan.rateBasis === 'flat'
  const revolving = loan.rateBasis === 'revolving_monthly'
  const hasTerms = loan.status !== 'no_terms' && loan.rateBasis !== null
  const subtitle = [loan.institution, loan.last4 ? `••${loan.last4}` : null].filter(Boolean).join(' ')

  return (
    <div className={`card loan-card${expanded ? ' loan-card--expanded' : ''}`}>
      <button type="button" className="loan-card__toggle" aria-expanded={expanded} onClick={onToggle}>
        <span className="loan-card__head">
          <span>
            <span className="loan-card__title" role="heading" aria-level={3}>{loan.name}</span>
            {subtitle && <span className="loan-card__subtitle">{subtitle}</span>}
          </span>
          <span className="loan-pill" style={{ '--tone': TONE_COLOR[badge.tone] } as CSSProperties}>{badge.label}</span>
        </span>

        <span className="loan-card__amount">
          {loan.balance === null ? 'Sin saldo' : formatUsd(loan.balance)}
          {loan.asOf && <span> al {formatDay(loan.asOf)}</span>}
        </span>

        {amortizing && progress.paidPct !== null && (
          <>
            <span className="loan-bar" role="img" aria-label={`${progress.paidPct} % del capital pagado`}>
              <span className="loan-bar__fill" style={{ width: `${progress.paidPct}%` }} />
            </span>
            <span className="loan-card__meta">
              {progress.paidPct} % pagado{progress.installments ? ` · cuotas ${progress.installments}` : ''}
            </span>
          </>
        )}

        {revolving && loan.lastStatementBalance !== null && (
          <span className="loan-card__meta">Último corte: {formatUsd(loan.lastStatementBalance)}</span>
        )}

        {hasTerms && (
          <span className="loan-card__facts">
            {loan.annualRate !== null && (
              <span>
                Tasa {formatPct(loan.annualRate)}
                {loan.effectiveMonthlyPct !== null && ` · costo efectivo ${formatPct(loan.effectiveMonthlyPct)} al mes`}
              </span>
            )}
            {loan.paymentAmount !== null && (
              <span>
                Cuota {formatUsd(loan.paymentAmount)}
                {loan.nextPaymentDate && ` · próximo pago ${formatDay(loan.nextPaymentDate)}`}
              </span>
            )}
            <span>
              {loan.estimatedEndDate ? `Fin estimado ${formatMonth(loan.estimatedEndDate)}` : 'Sin fecha estimada'}
              {loan.remainingInstallments !== null && loan.remainingInstallments > 0 &&
                ` · faltan ${loan.remainingInstallments} cuota${loan.remainingInstallments === 1 ? '' : 's'}`}
            </span>
          </span>
        )}
      </button>

      {expanded && <LoanDetail loan={loan} />}
    </div>
  )
}
