import type { SupabaseClient } from '@supabase/supabase-js';

// Net worth and loans. Every number comes from the SQL functions in
// supabase/migrations/20261201000001_net_worth_loans.sql and
// 20261207000001_net_worth_review_fixes.sql; this module only reads and maps.

export type SnapshotSource = 'online_banking' | 'statement' | 'app_screenshot' | 'calculated' | 'estimate';
export type RateBasis = 'nominal' | 'flat' | 'revolving_monthly';
export type LoanStatusCode =
  | 'on_track'
  | 'above_schedule'
  | 'ahead'
  | 'never_ends'
  | 'revolving'
  | 'no_terms'
  | 'no_snapshot';

export interface NetWorthMonth {
  monthStart: string;
  cutoff: string;
  liquidAssets: number;
  retirementAssets: number;
  illiquidAssets: number;
  totalAssets: number;
  debtTotal: number;
  securedDebt: number;
  unsecuredDebt: number;
  nonDebtLiabilities: number;
  netWorthTotal: number;
  netWorthLiquid: number;
  hasEstimates: boolean;
  staleItems: number;
  missingItems: number;
  /** Items with a balance at the cutoff, 0 included. null while the database lacks 20261207000001. */
  itemsWithBalance: number | null;
}

export interface LoanStatus {
  itemId: number;
  name: string;
  type: string;
  institution: string | null;
  last4: string | null;
  countsAsDebt: boolean;
  parentItemId: number | null;
  securedByItemId: number | null;
  sortOrder: number;
  asOf: string | null;
  balance: number | null;
  source: SnapshotSource | null;
  rateBasis: RateBasis | null;
  annualRate: number | null;
  originalAmount: number | null;
  termMonths: number | null;
  paymentAmount: number | null;
  fixedMonthlyFees: number | null;
  paymentDay: number | null;
  verifiedOn: string | null;
  installmentsPaid: number | null;
  theoreticalBalance: number | null;
  deviation: number | null;
  deviationPct: number | null;
  remainingInstallments: number | null;
  estimatedEndDate: string | null;
  nextPaymentDate: string | null;
  remainingInterest: number | null;
  remainingFees: number | null;
  effectiveMonthlyPct: number | null;
  lastStatementBalance: number | null;
  prevStatementBalance: number | null;
  statementChange: number | null;
  status: LoanStatusCode;
}

export interface LoanScheduleRow {
  installment: number;
  dueDate: string;
  theoreticalBalance: number;
}

export interface BalanceSnapshot {
  id: number;
  itemId: number;
  asOf: string;
  balance: number;
  source: SnapshotSource;
  installmentsPaid: number | null;
  installmentsTotal: number | null;
  notes: string | null;
}

const SNAPSHOT_COLUMNS = 'id, item_id, as_of, balance, source, installments_paid, installments_total, notes';

/** Postgres numerics arrive as strings; NULL must stay null ("sin saldo"), never 0. */
function numOrNull(v: unknown): number | null {
  return v === null || v === undefined ? null : Number(v);
}

export function mapNetWorthMonthRow(r: any): NetWorthMonth {
  return {
    monthStart: r.month_start,
    cutoff: r.cutoff,
    liquidAssets: Number(r.liquid_assets),
    retirementAssets: Number(r.retirement_assets),
    illiquidAssets: Number(r.illiquid_assets),
    totalAssets: Number(r.total_assets),
    debtTotal: Number(r.debt_total),
    securedDebt: Number(r.secured_debt),
    unsecuredDebt: Number(r.unsecured_debt),
    nonDebtLiabilities: Number(r.non_debt_liabilities),
    netWorthTotal: Number(r.net_worth_total),
    netWorthLiquid: Number(r.net_worth_liquid),
    hasEstimates: Boolean(r.has_estimates),
    staleItems: Number(r.stale_items),
    missingItems: Number(r.missing_items),
    itemsWithBalance: numOrNull(r.items_with_balance),
  };
}

export function mapLoanStatusRow(r: any): LoanStatus {
  return {
    itemId: Number(r.item_id),
    name: r.name,
    type: r.type,
    institution: r.institution ?? null,
    last4: r.last4 ?? null,
    countsAsDebt: Boolean(r.counts_as_debt),
    parentItemId: numOrNull(r.parent_item_id),
    securedByItemId: numOrNull(r.secured_by_item_id),
    sortOrder: Number(r.sort_order ?? 0),
    asOf: r.as_of ?? null,
    balance: numOrNull(r.balance),
    source: r.source ?? null,
    rateBasis: r.rate_basis ?? null,
    annualRate: numOrNull(r.annual_rate),
    originalAmount: numOrNull(r.original_amount),
    termMonths: numOrNull(r.term_months),
    paymentAmount: numOrNull(r.payment_amount),
    fixedMonthlyFees: numOrNull(r.fixed_monthly_fees),
    paymentDay: numOrNull(r.payment_day),
    verifiedOn: r.verified_on ?? null,
    installmentsPaid: numOrNull(r.installments_paid),
    theoreticalBalance: numOrNull(r.theoretical_balance),
    deviation: numOrNull(r.deviation),
    deviationPct: numOrNull(r.deviation_pct),
    remainingInstallments: numOrNull(r.remaining_installments),
    estimatedEndDate: r.estimated_end_date ?? null,
    nextPaymentDate: r.next_payment_date ?? null,
    remainingInterest: numOrNull(r.remaining_interest),
    remainingFees: numOrNull(r.remaining_fees),
    effectiveMonthlyPct: numOrNull(r.effective_monthly_pct),
    lastStatementBalance: numOrNull(r.last_statement_balance),
    prevStatementBalance: numOrNull(r.prev_statement_balance),
    statementChange: numOrNull(r.statement_change),
    status: r.status,
  };
}

function mapSnapshotRow(r: any): BalanceSnapshot {
  return {
    id: Number(r.id),
    itemId: Number(r.item_id),
    asOf: r.as_of,
    balance: Number(r.balance),
    source: r.source,
    installmentsPaid: numOrNull(r.installments_paid),
    installmentsTotal: numOrNull(r.installments_total),
    notes: r.notes ?? null,
  };
}

/** Assets, debts and both net worth figures per month, oldest first. Without `to`, the database uses today. */
export async function fetchNetWorthByMonth(client: SupabaseClient, from: string, to?: string): Promise<NetWorthMonth[]> {
  const { data, error } = await client.rpc('net_worth_by_month', to ? { p_from: from, p_to: to } : { p_from: from });
  if (error) throw error;
  return (data ?? []).map(mapNetWorthMonthRow);
}

/** Every liability against its payment plan at `asOf` (YYYY-MM-DD). Without it, the database uses today. */
export async function fetchLoanStatus(client: SupabaseClient, asOf?: string): Promise<LoanStatus[]> {
  const { data, error } = await client.rpc('loan_status', asOf ? { p_as_of: asOf } : {});
  if (error) throw error;
  return (data ?? []).map(mapLoanStatusRow);
}

/** Scheduled balance after each installment of one nominal or flat loan. */
export async function fetchLoanSchedule(client: SupabaseClient, itemId: number): Promise<LoanScheduleRow[]> {
  const { data, error } = await client.rpc('loan_schedule', { p_item_id: itemId });
  if (error) throw error;
  return (data ?? []).map((r: any) => ({
    installment: Number(r.installment),
    dueDate: r.due_date,
    theoreticalBalance: Number(r.theoretical_balance),
  }));
}

/** Every recorded balance of one item, oldest first. */
export async function fetchBalanceHistory(client: SupabaseClient, itemId: number): Promise<BalanceSnapshot[]> {
  const { data, error } = await client
    .from('balance_snapshots')
    .select(SNAPSHOT_COLUMNS)
    .eq('item_id', itemId)
    .order('as_of', { ascending: true });
  if (error) throw error;
  return (data ?? []).map(mapSnapshotRow);
}
