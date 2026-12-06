import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchBalanceHistory, fetchLoanSchedule, fetchLoanStatus, fetchNetWorthByMonth } from './net-worth.js';

function rpcClient(data: unknown[], calls: unknown[][] = [], error: unknown = null) {
  return {
    rpc: async (name: string, args: unknown) => {
      calls.push([name, args]);
      return { data: error ? null : data, error };
    },
  } as unknown as SupabaseClient;
}

const loanRow = {
  item_id: 7, name: 'zz nom', type: 'personal_loan', institution: 'Banco Ejemplo', last4: '1111',
  counts_as_debt: true, parent_item_id: null, secured_by_item_id: null, sort_order: 0,
  as_of: '2099-12-20', balance: '7055.88', source: 'online_banking',
  rate_basis: 'nominal', annual_rate: '12.0000', original_amount: '10000.00', term_months: 36,
  payment_amount: '332.14', fixed_monthly_fees: '0.00', payment_day: 15, verified_on: '2099-12-01',
  installments_paid: 12, theoretical_balance: '7055.88', deviation: null, deviation_pct: null,
  remaining_installments: 24, estimated_end_date: '2101-12-15', next_payment_date: '2100-01-15',
  remaining_interest: '915.61', remaining_fees: '0.00', effective_monthly_pct: '1.0000',
  last_statement_balance: null, prev_statement_balance: null, statement_change: null,
  status: 'on_track',
};

const emptyLoanRow = {
  item_id: 8, name: 'zz nosnap', type: 'personal_loan', institution: null, last4: null,
  counts_as_debt: true, parent_item_id: null, secured_by_item_id: null, sort_order: 0,
  as_of: null, balance: null, source: null,
  rate_basis: null, annual_rate: null, original_amount: null, term_months: null,
  payment_amount: null, fixed_monthly_fees: null, payment_day: null, verified_on: null,
  installments_paid: null, theoretical_balance: null, deviation: null, deviation_pct: null,
  remaining_installments: null, estimated_end_date: null, next_payment_date: null,
  remaining_interest: null, remaining_fees: null, effective_monthly_pct: null,
  last_statement_balance: null, prev_statement_balance: null, statement_change: null,
  status: 'no_snapshot',
};

describe('fetchLoanStatus', () => {
  it('maps numeric strings and keeps nulls as null', async () => {
    const [loan, empty] = await fetchLoanStatus(rpcClient([loanRow, emptyLoanRow]));

    expect(loan).toMatchObject({
      itemId: 7, balance: 7055.88, deviation: null, effectiveMonthlyPct: 1, remainingInstallments: 24,
      estimatedEndDate: '2101-12-15', annualRate: 12, originalAmount: 10000, remainingInterest: 915.61,
      countsAsDebt: true, status: 'on_track', rateBasis: 'nominal', source: 'online_banking',
    });
    const numericKeys = [
      'balance', 'annualRate', 'originalAmount', 'termMonths', 'paymentAmount', 'fixedMonthlyFees', 'paymentDay',
      'installmentsPaid', 'theoreticalBalance', 'deviation', 'deviationPct', 'remainingInstallments',
      'remainingInterest', 'remainingFees', 'effectiveMonthlyPct', 'lastStatementBalance',
      'prevStatementBalance', 'statementChange', 'parentItemId', 'securedByItemId',
    ] as const;
    for (const key of numericKeys) {
      expect(empty[key], key).toBeNull();
    }
    expect(empty.status).toBe('no_snapshot');
  });

  it('passes the date', async () => {
    const calls: unknown[][] = [];
    await fetchLoanStatus(rpcClient([], calls), '2026-11-30');
    expect(calls).toEqual([['loan_status', { p_as_of: '2026-11-30' }]]);
  });

  it('lets the database pick today', async () => {
    const calls: unknown[][] = [];
    await fetchLoanStatus(rpcClient([], calls));
    expect(calls).toEqual([['loan_status', {}]]);
  });

  it('throws the database error', async () => {
    const error = { code: '42883', message: 'function public.loan_status does not exist' };
    await expect(fetchLoanStatus(rpcClient([], [], error))).rejects.toBe(error);
  });
});

describe('fetchNetWorthByMonth', () => {
  const monthRow = {
    month_start: '2026-11-01', cutoff: '2026-11-30',
    liquid_assets: '5200.00', retirement_assets: '20000.00', illiquid_assets: '165000.00', total_assets: '190200.00',
    debt_total: '136500.00', secured_debt: '132000.00', unsecured_debt: '4500.00', non_debt_liabilities: '2000.00',
    net_worth_total: '53700.00', net_worth_liquid: '700.00', has_estimates: true, stale_items: 1, missing_items: 0,
    items_with_balance: 9,
  };

  it('passes both dates and maps the row', async () => {
    const calls: unknown[][] = [];
    const rows = await fetchNetWorthByMonth(rpcClient([monthRow], calls), '2026-10-01', '2026-11-30');
    expect(calls).toEqual([['net_worth_by_month', { p_from: '2026-10-01', p_to: '2026-11-30' }]]);
    expect(rows).toEqual([{
      monthStart: '2026-11-01', cutoff: '2026-11-30',
      liquidAssets: 5200, retirementAssets: 20000, illiquidAssets: 165000, totalAssets: 190200,
      debtTotal: 136500, securedDebt: 132000, unsecuredDebt: 4500, nonDebtLiabilities: 2000,
      netWorthTotal: 53700, netWorthLiquid: 700, hasEstimates: true, staleItems: 1, missingItems: 0,
      itemsWithBalance: 9,
    }]);
  });

  it('maps a missing items_with_balance to null (database without 20261207000001)', async () => {
    const { items_with_balance: _omitted, ...oldRow } = monthRow;
    const [row] = await fetchNetWorthByMonth(rpcClient([oldRow]), '2026-10-01', '2026-11-30');
    expect(row.itemsWithBalance).toBeNull();
  });

  it('omits p_to when not given', async () => {
    const calls: unknown[][] = [];
    await fetchNetWorthByMonth(rpcClient([], calls), '2026-10-01');
    expect(calls).toEqual([['net_worth_by_month', { p_from: '2026-10-01' }]]);
  });

  it('throws the database error', async () => {
    const error = { code: '42501', message: 'permission denied' };
    await expect(fetchNetWorthByMonth(rpcClient([], [], error), '2026-10-01')).rejects.toBe(error);
  });
});

describe('fetchLoanSchedule', () => {
  it('passes the item id and maps the rows', async () => {
    const calls: unknown[][] = [];
    const rows = await fetchLoanSchedule(
      rpcClient([{ installment: 12, due_date: '2099-12-15', theoretical_balance: '7055.88' }], calls),
      7,
    );
    expect(calls).toEqual([['loan_schedule', { p_item_id: 7 }]]);
    expect(rows).toEqual([{ installment: 12, dueDate: '2099-12-15', theoreticalBalance: 7055.88 }]);
  });

  it('throws the database error', async () => {
    const error = { code: '42501', message: 'permission denied' };
    await expect(fetchLoanSchedule(rpcClient([], [], error), 7)).rejects.toBe(error);
  });
});

describe('fetchBalanceHistory', () => {
  function tableClient(rows: unknown[], calls: unknown[][], error: unknown = null) {
    const q: any = {
      select: (cols: string) => { calls.push(['select', cols]); return q; },
      eq: (col: string, v: unknown) => { calls.push(['eq', col, v]); return q; },
      order: async (col: string, opts: unknown) => {
        calls.push(['order', col, opts]);
        return { data: error ? null : rows, error };
      },
    };
    return { from: (table: string) => { calls.push(['from', table]); return q; } } as unknown as SupabaseClient;
  }

  it("reads one item's snapshots oldest first", async () => {
    const calls: unknown[][] = [];
    const rows = await fetchBalanceHistory(tableClient([{
      id: 3, item_id: 7, as_of: '2099-11-20', balance: '7314.88', source: 'online_banking',
      installments_paid: null, installments_total: 36, notes: null,
    }], calls), 7);

    expect(calls).toEqual([
      ['from', 'balance_snapshots'],
      ['select', 'id, item_id, as_of, balance, source, installments_paid, installments_total, notes'],
      ['eq', 'item_id', 7],
      ['order', 'as_of', { ascending: true }],
    ]);
    expect(rows).toEqual([{
      id: 3, itemId: 7, asOf: '2099-11-20', balance: 7314.88, source: 'online_banking',
      installmentsPaid: null, installmentsTotal: 36, notes: null,
    }]);
  });

  it('throws the database error', async () => {
    const error = { code: '42501', message: 'permission denied' };
    await expect(fetchBalanceHistory(tableClient([], [], error), 7)).rejects.toBe(error);
  });
});
