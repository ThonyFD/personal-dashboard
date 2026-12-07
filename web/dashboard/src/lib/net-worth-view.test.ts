import { describe, expect, it } from 'vitest'
import type { LoanStatus, NetWorthMonth } from '@personal-dashboard/supabase-queries'
import { loanBadge, loanProgress, overviewNetWorth, splitLoans } from './net-worth-view'

function loan(overrides: Partial<LoanStatus> = {}): LoanStatus {
  return {
    itemId: 1, name: 'zz loan', type: 'personal_loan', institution: null, last4: null,
    countsAsDebt: true, parentItemId: null, securedByItemId: null, sortOrder: 0,
    asOf: null, balance: null, source: null,
    rateBasis: null, annualRate: null, originalAmount: null, termMonths: null,
    paymentAmount: null, fixedMonthlyFees: null, paymentDay: null, verifiedOn: null,
    installmentsPaid: null, theoreticalBalance: null, deviation: null, deviationPct: null,
    remainingInstallments: null, estimatedEndDate: null, nextPaymentDate: null,
    remainingInterest: null, remainingFees: null, effectiveMonthlyPct: null,
    lastStatementBalance: null, prevStatementBalance: null, statementChange: null,
    status: 'on_track',
    ...overrides,
  }
}

function month(overrides: Partial<NetWorthMonth> = {}): NetWorthMonth {
  return {
    monthStart: '2026-11-01', cutoff: '2026-11-30',
    liquidAssets: 0, retirementAssets: 0, illiquidAssets: 0, totalAssets: 0,
    debtTotal: 0, securedDebt: 0, unsecuredDebt: 0, nonDebtLiabilities: 0,
    netWorthTotal: 0, netWorthLiquid: 0, hasEstimates: false, staleItems: 0, missingItems: 0,
    itemsWithBalance: 0,
    ...overrides,
  }
}

describe('loanBadge', () => {
  it('labels every status', () => {
    expect(loanBadge(loan({ status: 'on_track' }))).toEqual({ label: 'En curva', tone: 'ok' })
    expect(loanBadge(loan({ status: 'above_schedule', deviation: 120 }))).toEqual({ label: 'Por encima +$120.00', tone: 'bad' })
    expect(loanBadge(loan({ status: 'ahead', deviation: -500 }))).toEqual({ label: 'Adelantado $500.00', tone: 'ok' })
    expect(loanBadge(loan({ status: 'never_ends' }))).toEqual({ label: 'La cuota no cubre el interés', tone: 'bad' })
    expect(loanBadge(loan({ status: 'no_terms' }))).toEqual({ label: 'Faltan condiciones', tone: 'muted' })
    expect(loanBadge(loan({ status: 'no_snapshot' }))).toEqual({ label: 'Sin saldo', tone: 'muted' })
  })

  it('shows a loan with balance 0 as paid, even when it was paid early', () => {
    expect(loanBadge(loan({ status: 'ahead', balance: 0, deviation: -7055.88 }))).toEqual({ label: 'Pagado', tone: 'ok' })
    expect(loanBadge(loan({ status: 'on_track', balance: 0 }))).toEqual({ label: 'Pagado', tone: 'ok' })
    expect(loanBadge(loan({ status: 'revolving', balance: 0, statementChange: -50 }))).toEqual({ label: 'Pagado', tone: 'ok' })
  })

  it('compares the last two card statements', () => {
    expect(loanBadge(loan({ status: 'revolving', statementChange: 100 })))
      .toEqual({ label: 'Subió $100.00 desde el corte anterior', tone: 'warn' })
    expect(loanBadge(loan({ status: 'revolving', statementChange: -50 })))
      .toEqual({ label: 'Bajó $50.00 desde el corte anterior', tone: 'ok' })
    expect(loanBadge(loan({ status: 'revolving', statementChange: 0 })))
      .toEqual({ label: 'Igual que el corte anterior', tone: 'ok' })
    expect(loanBadge(loan({ status: 'revolving', statementChange: null })))
      .toEqual({ label: 'Sin dos cortes para comparar', tone: 'muted' })
  })
})

describe('loanProgress', () => {
  it('measures principal paid and installments', () => {
    expect(loanProgress(loan({ originalAmount: 10000, balance: 7055.88, installmentsPaid: 12, termMonths: 36 })))
      .toEqual({ paidPct: 29.4, installments: '12 / 36' })
  })

  it('clamps a balance above the original amount to 0 %', () => {
    expect(loanProgress(loan({ originalAmount: 10000, balance: 10500 })).paidPct).toBe(0)
  })

  it('has no progress without a balance or a term', () => {
    expect(loanProgress(loan({ originalAmount: 10000, balance: null })).paidPct).toBeNull()
    expect(loanProgress(loan({ installmentsPaid: 3, termMonths: null })).installments).toBeNull()
  })
})

describe('splitLoans', () => {
  it('separates no-cost liabilities and sorts each list', () => {
    const rows = [
      loan({ itemId: 1, name: 'b', sortOrder: 2 }),
      loan({ itemId: 2, name: 'school', countsAsDebt: false }),
      loan({ itemId: 3, name: 'z', sortOrder: 1 }),
      loan({ itemId: 4, name: 'a', sortOrder: 2 }),
    ]
    const { debts, noCost } = splitLoans(rows)
    expect(debts.map((l) => l.itemId)).toEqual([3, 4, 1])
    expect(noCost.map((l) => l.itemId)).toEqual([2])
  })
})

describe('overviewNetWorth', () => {
  it('is null without data', () => {
    expect(overviewNetWorth(undefined)).toBeNull()
    expect(overviewNetWorth([])).toBeNull()
    expect(overviewNetWorth([month()])).toBeNull()
  })

  it('compares the current month with the previous one', () => {
    const months = [
      month({ monthStart: '2026-10-01', netWorthLiquid: 280, debtTotal: 137600, totalAssets: 1 }),
      month({ monthStart: '2026-11-01', netWorthLiquid: 700, debtTotal: 136500, totalAssets: 1 }),
    ]
    expect(overviewNetWorth(months)).toEqual({
      liquid: { value: 700, change: 420 },
      debt: { value: 136500, change: -1100 },
    })
  })

  it('has no change when the previous month was not loaded yet', () => {
    const months = [
      month({ monthStart: '2026-10-01', missingItems: 5 }),
      month({ monthStart: '2026-11-01', netWorthLiquid: 700, debtTotal: 136500, totalAssets: 190200 }),
    ]
    expect(overviewNetWorth(months)).toEqual({
      liquid: { value: 700, change: null },
      debt: { value: 136500, change: null },
    })
  })

  it('has no change when the previous month had fewer items with a balance', () => {
    const months = [
      month({ monthStart: '2026-10-01', netWorthLiquid: 280, debtTotal: 4000, totalAssets: 500, missingItems: 2 }),
      month({ monthStart: '2026-11-01', netWorthLiquid: 700, debtTotal: 136500, totalAssets: 190200, missingItems: 0 }),
    ]
    expect(overviewNetWorth(months)?.debt.change).toBeNull()
  })

  it('shows zero balances once items are loaded, and compares with a zero month', () => {
    // The last debt paid off: every balance is 0, but the items are there.
    const paidOff = [
      month({ monthStart: '2026-10-01', debtTotal: 4000, netWorthLiquid: -4000, itemsWithBalance: 1 }),
      month({ monthStart: '2026-11-01', itemsWithBalance: 1 }),
    ]
    expect(overviewNetWorth(paidOff)).toEqual({
      liquid: { value: 0, change: 4000 },
      debt: { value: 0, change: -4000 },
    })
    const fromZero = [
      month({ monthStart: '2026-10-01', itemsWithBalance: 1 }),
      month({ monthStart: '2026-11-01', debtTotal: 500, netWorthLiquid: -500, itemsWithBalance: 1 }),
    ]
    expect(overviewNetWorth(fromZero)?.debt).toEqual({ value: 500, change: 500 })
  })

  it('falls back to the totals when the database has no items_with_balance yet', () => {
    expect(overviewNetWorth([month({ itemsWithBalance: null })])).toBeNull()
    expect(overviewNetWorth([month({ itemsWithBalance: null, debtTotal: 500 })])?.debt).toEqual({ value: 500, change: null })
  })

  it('has no change with a single month', () => {
    expect(overviewNetWorth([month({ netWorthLiquid: 700, debtTotal: 136500 })])).toEqual({
      liquid: { value: 700, change: null },
      debt: { value: 136500, change: null },
    })
  })
})
