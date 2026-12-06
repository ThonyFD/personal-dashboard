import { formatUsd, type LoanStatus, type NetWorthMonth } from '@personal-dashboard/supabase-queries'

export type BadgeTone = 'ok' | 'warn' | 'bad' | 'muted'

/** Short Spanish label and tone for a loan's status, as shown on its card. */
export function loanBadge(s: LoanStatus): { label: string; tone: BadgeTone } {
  if (s.balance === 0) return { label: 'Pagado', tone: 'ok' }
  switch (s.status) {
    case 'on_track':
      return { label: 'En curva', tone: 'ok' }
    case 'above_schedule':
      return { label: `Por encima +${formatUsd(s.deviation ?? 0)}`, tone: 'bad' }
    case 'ahead':
      return { label: `Adelantado ${formatUsd(Math.abs(s.deviation ?? 0))}`, tone: 'ok' }
    case 'never_ends':
      return { label: 'La cuota no cubre el interés', tone: 'bad' }
    case 'revolving':
      if (s.statementChange === null) return { label: 'Sin dos cortes para comparar', tone: 'muted' }
      if (s.statementChange > 0) return { label: `Subió ${formatUsd(s.statementChange)} desde el corte anterior`, tone: 'warn' }
      if (s.statementChange < 0) return { label: `Bajó ${formatUsd(-s.statementChange)} desde el corte anterior`, tone: 'ok' }
      return { label: 'Igual que el corte anterior', tone: 'ok' }
    case 'no_terms':
      return { label: 'Faltan condiciones', tone: 'muted' }
    case 'no_snapshot':
      return { label: 'Sin saldo', tone: 'muted' }
  }
}

/** Principal paid against the original amount (0 to 100, one decimal) and "paid / total" installments. */
export function loanProgress(s: LoanStatus): { paidPct: number | null; installments: string | null } {
  const paidPct =
    s.originalAmount && s.originalAmount > 0 && s.balance !== null
      ? Math.min(100, Math.max(0, Math.round(((s.originalAmount - s.balance) / s.originalAmount) * 1000) / 10))
      : null
  const installments =
    s.installmentsPaid !== null && s.termMonths !== null ? `${s.installmentsPaid} / ${s.termMonths}` : null
  return { paidPct, installments }
}

function bySortThenName(a: LoanStatus, b: LoanStatus): number {
  return a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)
}

/** Debts first; liabilities that do not count as debt (school plan) go apart. */
export function splitLoans(rows: LoanStatus[]): { debts: LoanStatus[]; noCost: LoanStatus[] } {
  return {
    debts: rows.filter((r) => r.countsAsDebt).sort(bySortThenName),
    noCost: rows.filter((r) => !r.countsAsDebt).sort(bySortThenName),
  }
}

/**
 * Some item counts this month, even when every balance is 0 (last debt paid off).
 * Without items_with_balance (database before 20261207000001) only non-zero totals tell.
 */
function hasData(m: NetWorthMonth): boolean {
  return (m.itemsWithBalance ?? 0) > 0 || m.missingItems !== 0
    || m.totalAssets !== 0 || m.debtTotal !== 0 || m.nonDebtLiabilities !== 0
}

/**
 * Values for the two Overview cards: liquid net worth and total debt of the last month,
 * with the change against the month before. null when nothing has been loaded yet.
 */
export function overviewNetWorth(
  months: NetWorthMonth[] | undefined,
): { liquid: { value: number; change: number | null }; debt: { value: number; change: number | null } } | null {
  if (!months || months.length === 0) return null
  const current = months[months.length - 1]
  if (!hasData(current)) return null
  // A month where some items had no balance yet is not comparable: the first balance of an
  // item would show up as a change worth its whole value (rollout day, a newly loaded item).
  const candidate = months.length > 1 ? months[months.length - 2] : null
  const previous =
    candidate && hasData(candidate) && candidate.missingItems <= current.missingItems ? candidate : null
  return {
    liquid: { value: current.netWorthLiquid, change: previous ? current.netWorthLiquid - previous.netWorthLiquid : null },
    debt: { value: current.debtTotal, change: previous ? current.debtTotal - previous.debtTotal : null },
  }
}
