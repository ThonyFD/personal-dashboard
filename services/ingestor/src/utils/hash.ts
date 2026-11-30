// Hashing utilities for idempotency
import crypto from 'node:crypto';

export function sha256(data: string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

export function generateEmailBodyHash(body: string): string {
  // Remove whitespace variations for consistent hashing
  const normalized = body.trim().replace(/\s+/g, ' ');
  return sha256(normalized);
}

export function generateIdempotencyKey(
  provider: string,
  referenceNumber: string | null | undefined,
  emailId: number,
  txnDate: Date,
  amount: number,
  merchant: string
): string {
  // The bank's reference number is the true unique identity of a transaction.
  // A single payment can arrive as several emails (e.g. Banisi sends two
  // "Confirmación de Pago" messages), all sharing the same reference. Keying on
  // it deduplicates across distinct emails and across re-parses of the same email.
  const ref = referenceNumber?.trim();
  if (ref) {
    return sha256(`${provider}|ref|${ref}`);
  }
  // Fallback for transactions without a reference: deterministic key anchored to
  // the email and the calendar day. Note we use the DAY only (not the full
  // timestamp) — the parsed time-of-day can vary between runs/parsers and would
  // otherwise produce a different key for the same logical transaction.
  const day = txnDate.toISOString().split('T')[0];
  return sha256(`${provider}|${emailId}|${day}|${amount}|${merchant.toLowerCase()}`);
}

/**
 * Merchant identity key (merchants.normalized_name, unique).
 *
 * Only lowercase letters and digits are kept, spaces included in what is dropped:
 * banks and Yappy write the same merchant as "ACME.COM/BILL" or "ACME.COM BILL",
 * "MC BURGERS" or "MCBURGERS", "SOL & LUNA CAFE" or "SolLunaCafe".
 *
 * get_or_create_merchant() reduces the key it receives the same way, so the
 * database and this function always agree. Changing this function needs a
 * migration that re-keys the existing merchants, or merchants split in two.
 */
export function normalizeMerchantName(name: string): string {
  return name
    .normalize('NFD')                  // Decompose ñ → n + combining tilde
    .replace(/[̀-ͯ]/g, '')   // Strip combining diacritical marks
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');        // Keep letters and digits only
}

export function simpleNormalizeMerchantName(name: string): string {
  return name.toLowerCase().trim();
}
