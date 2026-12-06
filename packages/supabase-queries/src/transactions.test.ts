import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  computeBusiestMerchant,
  computeTopMerchant,
  exportTransactionsCSV,
  fetchTransactionSummary,
  fetchTransactionFilterOptions,
  fetchTransactionsPaginated,
  isOwnAccountTransfer,
  isSpending,
  mapTransactionRow,
  setTransactionCategory,
} from './transactions.js';

// Query builder stand-in: every call chains, awaiting it gives the rows.
function rowsClient(rows: unknown[]) {
  const selects: string[] = [];
  const builder: any = new Proxy(
    {},
    {
      get: (_target, prop) => {
        if (prop === 'then') return (resolve: (v: unknown) => void) => resolve({ data: rows, error: null });
        if (prop === 'select') return (columns: string) => {
          selects.push(columns);
          return builder;
        };
        return () => builder;
      },
    },
  );
  const client = { from: () => builder } as unknown as SupabaseClient;
  return { client, selects };
}

const own = { merchant_name: 'OWN SAVINGS', amount: 500, txn_type: 'TRANSFER', merchant_is_own_account: true };
const cafe = { merchant_name: 'CAFE', amount: 12, txn_type: 'PURCHASE', merchant_is_own_account: false };
const cafe2 = { merchant_name: 'CAFE', amount: 8, txn_type: 'PURCHASE', merchant_is_own_account: false };
const friend = { merchant_name: 'FRIEND', amount: 40, txn_type: 'TRANSFER', merchant_is_own_account: false };
const refund = { merchant_name: 'CAFE', amount: 5, txn_type: 'REFUND', merchant_is_own_account: false };

describe('transaction category override', () => {
  it('maps the raw override independently of the merchant category', () => {
    const txn = mapTransactionRow({
      id: 5,
      merchant_normalized_name: 'TEST MERCHANT',
      merchant_category_id: 2,
      category_id: 9,
      transaction_category_id: 9,
    });

    expect(txn.categoryOverrideId).toBe(9);
    expect(txn.merchant?.categoryId).toBe(2);
    expect(txn.merchant?.categoryRef?.id).toBe(9);
  });

  it('maps a missing override to null', () => {
    expect(mapTransactionRow({ id: 5 }).categoryOverrideId).toBeNull();
  });

  it('selects the override in the paginated list', async () => {
    const { client, selects } = rowsClient([{ id: 5, transaction_category_id: 9 }]);
    const result = await fetchTransactionsPaginated(client);

    expect(selects[0].split(', ').at(-1)).toBe('transaction_category_id');
    expect(result.transactions[0].categoryOverrideId).toBe(9);
  });
});

describe('setTransactionCategory', () => {
  function updateClient(error: unknown = null) {
    const calls: unknown[][] = [];
    const client = {
      from: (table: string) => ({
        update: (values: unknown) => ({
          eq: async (column: string, id: number) => {
            calls.push([table, values, column, id]);
            return { error };
          },
        }),
      }),
    } as unknown as SupabaseClient;
    return { client, calls };
  }

  it.each([9, null])('writes category_id %s to the requested transaction', async (categoryId) => {
    const { client, calls } = updateClient();
    await setTransactionCategory(client, 5, categoryId);
    expect(calls).toEqual([['transactions', { category_id: categoryId }, 'id', 5]]);
  });

  it('throws the Supabase error', async () => {
    const error = { code: '42501', message: 'permission denied' };
    const { client } = updateClient(error);
    await expect(setTransactionCategory(client, 5, 9)).rejects.toBe(error);
  });
});

describe('isSpending', () => {
  it('counts debit types', () => {
    expect(isSpending(cafe)).toBe(true);
    expect(isSpending(friend)).toBe(true);
  });

  it('never counts a transfer between own accounts', () => {
    expect(isOwnAccountTransfer(own)).toBe(true);
    expect(isSpending(own)).toBe(false);
  });

  it('does not count refunds or income', () => {
    expect(isSpending(refund)).toBe(false);
    expect(isSpending({ ...cafe, txn_type: 'INCOME' })).toBe(false);
  });

  it('reads the flag from a mapped Transaction too', () => {
    const mapped = mapTransactionRow({
      id: 1,
      txn_type: 'TRANSFER',
      amount: '500',
      merchant_normalized_name: 'OWN SAVINGS',
      merchant_is_own_account: true,
    });
    expect(isOwnAccountTransfer(mapped)).toBe(true);
    expect(isSpending(mapped)).toBe(false);
  });
});

describe('top and busiest merchant', () => {
  it('an own account never wins top merchant, even with the biggest amount', () => {
    expect(computeTopMerchant([own, cafe, friend])).toEqual({
      topMerchant: 'FRIEND',
      topMerchantAmount: 40,
      topMerchantCount: 1,
    });
  });

  it('an own account never wins busiest merchant, even with the most rows', () => {
    expect(computeBusiestMerchant([own, own, own, cafe, cafe2]).busiestMerchant).toBe('CAFE');
  });
});

describe('fetchTransactionSummary', () => {
  it('leaves own-account transfers out of the total amount but keeps them in the count', async () => {
    const { client, selects } = rowsClient([own, cafe, friend]);
    const summary = await fetchTransactionSummary(client);
    expect(selects[0]).toContain('merchant_is_own_account');
    expect(summary.totalAmount).toBe(52);
    expect(summary.totalCount).toBe(3);
    expect(summary.topMerchant).toBe('FRIEND');
  });

  it('is spending: income is left out and refunds are subtracted', async () => {
    const income = { merchant_name: 'FRIEND', amount: 300, txn_type: 'INCOME', merchant_is_own_account: false };
    const { client } = rowsClient([cafe, friend, refund, income, own]);
    const summary = await fetchTransactionSummary(client);
    // 12 + 40 spent, minus the 5 refund; no income, no own transfer.
    expect(summary.totalAmount).toBe(47);
    expect(summary.totalCount).toBe(5);
  });

  it('a card payment flagged as own account does not count twice', async () => {
    const cardPayment = { merchant_name: 'CARD PAYMENT', amount: 1000, txn_type: 'PAYMENT', merchant_is_own_account: true };
    const bill = { merchant_name: 'PHONE', amount: 20, txn_type: 'PAYMENT', merchant_is_own_account: false };
    const { client } = rowsClient([cafe, cardPayment, bill]);
    expect((await fetchTransactionSummary(client)).totalAmount).toBe(32);
  });
});

describe('merchant filter', () => {
  // Records every eq() so the test sees which columns were filtered.
  function eqClient() {
    const eqs: unknown[][] = [];
    const builder: any = new Proxy(
      {},
      {
        get: (_target, prop) => {
          if (prop === 'then') return (resolve: (v: unknown) => void) => resolve({ data: [], error: null, count: 0 });
          if (prop === 'eq') return (...args: unknown[]) => {
            eqs.push(args);
            return builder;
          };
          return () => builder;
        },
      },
    );
    return { client: { from: () => builder } as unknown as SupabaseClient, eqs };
  }

  it('filters the list, the summary and the export by merchant id', async () => {
    for (const run of [
      (c: SupabaseClient) => fetchTransactionsPaginated(c, 1, 10, { merchantId: 42 }),
      (c: SupabaseClient) => fetchTransactionSummary(c, { merchantId: 42 }),
      (c: SupabaseClient) => exportTransactionsCSV(c, undefined, undefined, { merchantId: 42 }),
    ]) {
      const { client, eqs } = eqClient();
      await run(client);
      expect(eqs).toContainEqual(['merchant_id', 42]);
    }
  });

  it('adds no merchant filter without a merchant id', async () => {
    const { client, eqs } = eqClient();
    await fetchTransactionsPaginated(client, 1, 10, { searchTerm: 'x' });
    expect(eqs.some(([column]) => column === 'merchant_id')).toBe(false);
  });
});

describe('income exclusion', () => {
  it('excludes income in the list, summary, filter options and CSV queries', async () => {
    const neq = vi.fn(() => builder);
    const builder: any = new Proxy({}, {
      get: (_target, prop) => {
        if (prop === 'then') return (resolve: (v: unknown) => void) => resolve({ data: [], error: null, count: 0 });
        return prop === 'neq' ? neq : () => builder;
      },
    });
    const client = { from: () => builder } as unknown as SupabaseClient;
    const filters = { excludeIncome: true };
    for (const run of [
      () => fetchTransactionsPaginated(client, 1, 10, filters),
      () => fetchTransactionSummary(client, filters),
      () => fetchTransactionFilterOptions(client, undefined, undefined, filters),
      () => exportTransactionsCSV(client, undefined, undefined, filters),
    ]) {
      neq.mockClear();
      await run();
      expect(neq).toHaveBeenCalledTimes(1);
      expect(neq).toHaveBeenCalledWith('txn_type', 'INCOME');
    }
    neq.mockClear();
    await fetchTransactionsPaginated(client);
    expect(neq).not.toHaveBeenCalled();
  });
});

describe('category filter', () => {
  it('applies the same category condition to the list, summary and CSV', async () => {
    const eq = vi.fn(() => builder);
    const is = vi.fn(() => builder);
    const builder: any = new Proxy({}, {
      get: (_target, prop) => {
        if (prop === 'then') return (resolve: (v: unknown) => void) => resolve({ data: [], error: null, count: 0 });
        if (prop === 'eq') return eq;
        if (prop === 'is') return is;
        return () => builder;
      },
    });
    const client = { from: () => builder } as unknown as SupabaseClient;
    for (const run of [
      (categoryId?: number | null) => fetchTransactionsPaginated(client, 1, 10, { categoryId }),
      (categoryId?: number | null) => fetchTransactionSummary(client, { categoryId }),
      (categoryId?: number | null) => exportTransactionsCSV(client, undefined, undefined, { categoryId }),
    ]) {
      eq.mockClear();
      is.mockClear();
      await run();
      expect(eq).not.toHaveBeenCalled();
      expect(is).not.toHaveBeenCalled();
      await run(42);
      expect(eq).toHaveBeenCalledWith('category_id', 42);
      await run(null);
      expect(is).toHaveBeenCalledWith('category_id', null);
    }
  });
});
