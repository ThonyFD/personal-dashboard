import { supabase } from '../lib/supabase';
import {
  fetchBalanceHistory as _fetchBalanceHistory,
  fetchLoanSchedule as _fetchLoanSchedule,
  fetchLoanStatus as _fetchLoanStatus,
  fetchNetWorthByMonth as _fetchNetWorthByMonth,
} from '@personal-dashboard/supabase-queries';

export type {
  BalanceSnapshot,
  LoanScheduleRow,
  LoanStatus,
  LoanStatusCode,
  NetWorthMonth,
  RateBasis,
  SnapshotSource,
} from '@personal-dashboard/supabase-queries';

/** Every number comes from the SQL functions, so the page, Overview and Claude by SQL agree. */
export const fetchLoanStatus = (asOf?: string) => _fetchLoanStatus(supabase, asOf);

export const fetchLoanSchedule = (itemId: number) => _fetchLoanSchedule(supabase, itemId);

export const fetchBalanceHistory = (itemId: number) => _fetchBalanceHistory(supabase, itemId);

export const fetchNetWorthByMonth = (from: string, to?: string) => _fetchNetWorthByMonth(supabase, from, to);
