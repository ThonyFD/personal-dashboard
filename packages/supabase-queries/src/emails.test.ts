import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { fetchGmailMessageId, fetchParsedGmailMessageIds } from './emails.js';

function client(parsedIds: Set<string>, calls: string[][]) {
  return {
    from: () => ({
      select: () => ({
        in: (_col: string, ids: string[]) => ({
          eq: async () => {
            calls.push(ids);
            return { data: ids.filter((id) => parsedIds.has(id)).map((gmail_message_id) => ({ gmail_message_id })), error: null };
          },
        }),
      }),
    }),
  } as unknown as SupabaseClient;
}

describe('fetchParsedGmailMessageIds', () => {
  it('returns only the parsed ids, querying in chunks of 100', async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `m${i}`);
    const calls: string[][] = [];
    const parsed = await fetchParsedGmailMessageIds(client(new Set(['m0', 'm150', 'm249']), calls), ids);

    expect([...parsed].sort()).toEqual(['m0', 'm150', 'm249']);
    expect(calls.map((c) => c.length)).toEqual([100, 100, 50]);
  });

  it('does nothing for an empty list', async () => {
    const calls: string[][] = [];
    expect((await fetchParsedGmailMessageIds(client(new Set(), calls), [])).size).toBe(0);
    expect(calls).toEqual([]);
  });
});

describe('fetchGmailMessageId', () => {
  function emailClient(row: unknown) {
    const calls: { method: string; args: unknown[] }[] = [];
    const builder: any = {
      select: (...args: unknown[]) => (calls.push({ method: 'select', args }), builder),
      eq: (...args: unknown[]) => (calls.push({ method: 'eq', args }), builder),
      maybeSingle: async () => ({ data: row, error: null }),
    };
    const client = {
      from: (table: string) => (calls.push({ method: 'from', args: [table] }), builder),
    } as unknown as SupabaseClient;
    return { client, calls };
  }

  it('returns the Gmail id of the email a transaction came from', async () => {
    const { client, calls } = emailClient({ gmail_message_id: '18c2f0a1b2c3d4e5' });
    expect(await fetchGmailMessageId(client, 12)).toBe('18c2f0a1b2c3d4e5');
    expect(calls).toEqual([
      { method: 'from', args: ['emails'] },
      { method: 'select', args: ['gmail_message_id'] },
      { method: 'eq', args: ['id', 12] },
    ]);
  });

  it('is null when the email is gone', async () => {
    const { client } = emailClient(null);
    expect(await fetchGmailMessageId(client, 12)).toBeNull();
  });
});
