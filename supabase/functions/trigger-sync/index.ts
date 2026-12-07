// Starts daily-email-sync.yml on GitHub for the dashboard's "Sync" button.
//
// The GitHub token lives here as the secret GITHUB_DISPATCH_TOKEN, never in the
// web bundle: anything named VITE_* is shipped to every browser in plain text.
// Token: fine-grained PAT, only this repository, permission "Actions: Read and write".
//
// Only the app owner may call it (public.is_owner(), evaluated with the
// caller's JWT). verify_jwt stays on, so the gateway rejects anonymous calls.
//
// Logs carry status codes only: no tokens, no user data.

import { createClient } from 'npm:@supabase/supabase-js@2';

const GITHUB_DISPATCH_URL =
  'https://api.github.com/repos/ThonyFD/personal-dashboard/actions/workflows/daily-email-sync.yml/dispatches';
const GITHUB_REF = 'main';
const MAX_LOOKBACK_DAYS = 365;

const ALLOWED_ORIGINS = new Set([
  'https://personal.thonyfd.com',
  'https://personal-finantial-dashboard.web.app',
  'https://personal-finantial-dashboard.firebaseapp.com',
  'http://localhost:3000',
]);

function corsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
  if (origin && ALLOWED_ORIGINS.has(origin)) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

/** undefined when absent; null when present but not a whole number in range. */
function parseLookbackDays(value: unknown): number | undefined | null {
  if (value === undefined || value === null || value === '') return undefined;
  const days = Number(value);
  return Number.isInteger(days) && days >= 1 && days <= MAX_LOOKBACK_DAYS ? days : null;
}

Deno.serve(async (req) => {
  const cors = corsHeaders(req.headers.get('Origin'));
  const reply = (status: number, body: Record<string, unknown>) =>
    Response.json(body, { status, headers: cors });

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed' });

  const authorization = req.headers.get('Authorization');
  if (!authorization) return reply(401, { error: 'Not signed in' });

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false },
  });
  const { data: isOwner, error: ownerError } = await supabase.rpc('is_owner');
  if (ownerError) {
    console.error('trigger-sync: owner check failed', ownerError.code);
    return reply(500, { error: 'Owner check failed' });
  }
  if (isOwner !== true) return reply(403, { error: 'Only the owner can start a sync' });

  let body: { lookbackDays?: unknown } = {};
  try {
    body = await req.json();
  } catch {
    // Empty body: sync with the workflow's automatic lookback.
  }
  const lookbackDays = parseLookbackDays(body.lookbackDays);
  if (lookbackDays === null) {
    return reply(400, { error: `lookbackDays must be a whole number from 1 to ${MAX_LOOKBACK_DAYS}` });
  }

  const token = Deno.env.get('GITHUB_DISPATCH_TOKEN');
  if (!token) {
    console.error('trigger-sync: GITHUB_DISPATCH_TOKEN is not set');
    return reply(500, { error: 'Sync is not configured on the server' });
  }

  const dispatch: Record<string, unknown> = { ref: GITHUB_REF };
  if (lookbackDays) dispatch.inputs = { lookback_days: String(lookbackDays) };

  const res = await fetch(GITHUB_DISPATCH_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'Content-Type': 'application/json',
      'User-Agent': 'personal-dashboard-trigger-sync',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    body: JSON.stringify(dispatch),
  });

  if (!res.ok) {
    console.error('trigger-sync: GitHub dispatch failed', res.status);
    const hint = res.status === 401 ? ' (token expired or revoked)' : '';
    return reply(502, { error: `GitHub API error ${res.status}${hint}` });
  }

  return reply(200, { ok: true });
});
