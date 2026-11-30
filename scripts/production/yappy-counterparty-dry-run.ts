/**
 * Read-only audit of existing Yappy transactions with a generic stored name.
 * npx tsx scripts/production/yappy-counterparty-dry-run.ts
 * Uses GCP ADC for Secret Manager. Does not persist OAuth tokens or print PII.
 */
import { SecretManagerServiceClient } from '@google-cloud/secret-manager';
import { createClient } from '@supabase/supabase-js';
import { google } from 'googleapis';
import type { GmailMessage } from '../../services/ingestor/src/types';
import { YappyParser } from '../../services/ingestor/src/parsers/yappy';
import { extractEmailBody } from './lib/gmail-body';

const GENERIC = 'Yappy Payment';
const PAGE_SIZE = 500;
type Candidate = {
  id: number;
  amount: number | string;
  txn_type: string;
  currency: string;
  reference_number: string | null;
  email: { gmail_message_id: string } | null;
};

async function run() {
  const project = process.env.GOOGLE_CLOUD_PROJECT || 'mail-reader-433802';
  const secretClient = new SecretManagerServiceClient();
  async function secret(id: string): Promise<string> {
    const [version] = await secretClient.accessSecretVersion({
      name: `projects/${project}/secrets/${id}/versions/latest`,
    });
    const value = version.payload?.data?.toString().trim();
    if (!value) throw new Error('Empty secret');
    return value;
  }
  const [url, key, clientId, clientSecret, refreshToken] = await Promise.all([
    process.env.SUPABASE_URL || secret('supabase-url'),
    process.env.SUPABASE_SERVICE_ROLE_KEY || secret('supabase-service-role-key'),
    secret('gmail-oauth-client-id'),
    secret('gmail-oauth-client-secret'),
    secret('gmail-oauth-refresh-token'),
  ]);
  const db = createClient(url, key, { auth: { persistSession: false } });
  const auth = new google.auth.OAuth2(clientId, clientSecret);
  auth.setCredentials({ refresh_token: refreshToken });
  const gmail = google.gmail({ version: 'v1', auth });
  const parser = new YappyParser();

  const candidates: Candidate[] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await db.from('transactions')
      .select('id, amount, txn_type, currency, reference_number, email:emails(gmail_message_id)')
      .eq('provider', 'yappy')
      .ilike('merchant_name', GENERIC)
      .order('id')
      .range(offset, offset + PAGE_SIZE - 1)
      .returns<Candidate[]>();
    if (error) throw new Error(`Supabase SELECT failed (${error.code})`);
    candidates.push(...data);
    if (data.length < PAGE_SIZE) break;
  }
  console.log(`Candidatas: ${candidates.length}. Consultando Gmail sin escrituras.`);

  if (candidates.some(row => row.email?.gmail_message_id)) await auth.getAccessToken();
  const counts = {
    recuperables: 0, sinCorreoVinculado: 0, correoNoEncontrado: 0,
    errorGmail: 0, noSePudoParsear: 0, sinNombre: 0, datosNoCoinciden: 0,
  };
  for (const row of candidates) {
    const gmailId = row.email?.gmail_message_id;
    if (!gmailId) {
      counts.sinCorreoVinculado++;
      continue;
    }
    let message: GmailMessage;
    try {
      const { data } = await gmail.users.messages.get({
        userId: 'me', id: gmailId, format: 'full',
      }, { retry: true });
      message = data as unknown as GmailMessage;
    } catch (error) {
      if ((error as { response?: { status?: number } }).response?.status === 404) {
        counts.correoNoEncontrado++;
      } else {
        counts.errorGmail++;
      }
      continue;
    } finally {
      await new Promise(resolve => setTimeout(resolve, 100));
    }

    const body = extractEmailBody(message, parser.wantsHtmlBody);
    const subject = message.payload?.headers?.find(h => h.name.toLowerCase() === 'subject')?.value || '';
    const parsed = parser.shouldIgnore(body, message, subject) ? null : parser.parse(body, message);
    if (!parsed) counts.noSePudoParsear++;
    else if (!parsed.merchant || parsed.merchant.trim().toLowerCase() === GENERIC.toLowerCase()) counts.sinNombre++;
    else if (
      Math.round(parsed.amount * 100) !== Math.round(Number(row.amount) * 100)
      || parsed.type !== row.txn_type.toLowerCase()
      || parsed.currency !== row.currency
      || (row.reference_number && parsed.referenceNumber
        && row.reference_number.toUpperCase() !== parsed.referenceNumber.toUpperCase())
    ) counts.datosNoCoinciden++;
    else counts.recuperables++;
  }
  console.log(JSON.stringify(counts, null, 2));
  if (counts.errorGmail) process.exitCode = 1;
}

run().catch((error: unknown) => {
  // Never print HTTP request details; they may contain tokens or message data.
  const info = error as { code?: number | string; response?: { status?: number } };
  console.error('No se pudo completar la simulación. Código:', info.response?.status ?? info.code ?? 'desconocido');
  process.exitCode = 1;
});
