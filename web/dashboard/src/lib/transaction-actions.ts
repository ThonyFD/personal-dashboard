// Links behind the actions of the transaction detail. A merchant is passed in the
// URL (?merchant=<id>), so the filtered view survives a reload and can be shared
// between pages.

export const MERCHANT_PARAM = 'merchant'

export function inheritOptionLabel(merchantCategoryName: string | null): string {
  return `Igual que el comercio (${merchantCategoryName ?? 'sin categoría'})`
}

/** The merchant id in a ?merchant= value, or null for anything else. */
export function parseMerchantParam(value: string | null): number | null {
  if (!value || !/^\d+$/.test(value)) return null
  const id = Number(value)
  return id > 0 ? id : null
}

export function merchantPagePath(merchantId: number): string {
  return `/finance/merchants?${MERCHANT_PARAM}=${merchantId}`
}

export function merchantTransactionsPath(merchantId: number): string {
  return `/finance/transactions?${MERCHANT_PARAM}=${merchantId}`
}

/**
 * Gmail link to the email a transaction came from. authuser picks the signed-in
 * Google account when the browser has several; without it, the first one.
 */
export function gmailMessageUrl(messageId: string, accountEmail: string | null): string {
  const hash = `#all/${encodeURIComponent(messageId)}`
  return accountEmail
    ? `https://mail.google.com/mail/?authuser=${encodeURIComponent(accountEmail)}${hash}`
    : `https://mail.google.com/mail/u/0/${hash}`
}
