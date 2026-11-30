import { describe, expect, it } from 'vitest'
import {
  gmailMessageUrl,
  merchantPagePath,
  merchantTransactionsPath,
  parseMerchantParam,
} from './transaction-actions'

describe('gmailMessageUrl', () => {
  it('opens the message in the signed-in Google account', () => {
    expect(gmailMessageUrl('18c2f0a1b2c3d4e5', 'owner@example.com')).toBe(
      'https://mail.google.com/mail/?authuser=owner%40example.com#all/18c2f0a1b2c3d4e5'
    )
  })

  it('falls back to the first Gmail account without an email', () => {
    expect(gmailMessageUrl('18c2f0a1b2c3d4e5', null)).toBe(
      'https://mail.google.com/mail/u/0/#all/18c2f0a1b2c3d4e5'
    )
  })

  it('escapes the message id', () => {
    expect(gmailMessageUrl('a/b#c', null)).toBe('https://mail.google.com/mail/u/0/#all/a%2Fb%23c')
  })
})

describe('parseMerchantParam', () => {
  it('reads a merchant id', () => {
    expect(parseMerchantParam('7')).toBe(7)
  })

  it.each([null, '', 'abc', '0', '-3', '1.5', '7abc'])('ignores %j', (value) => {
    expect(parseMerchantParam(value)).toBeNull()
  })
})

describe('merchant links', () => {
  it('goes to the merchant on the Merchants page', () => {
    expect(merchantPagePath(7)).toBe('/finance/merchants?merchant=7')
  })

  it('goes to the transactions of the merchant', () => {
    expect(merchantTransactionsPath(7)).toBe('/finance/transactions?merchant=7')
  })
})
