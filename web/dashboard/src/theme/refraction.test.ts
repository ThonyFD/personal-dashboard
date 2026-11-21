import { describe, expect, it } from 'vitest'
import { supportsRefraction } from './refraction'

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15'
const FIREFOX = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:127.0) Gecko/20100101 Firefox/127.0'
const CRIOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.0.0 Mobile/15E148 Safari/604.1'

const yes = () => true
const no = () => false

describe('supportsRefraction', () => {
  it('is true for Chrome desktop when supported', () => {
    expect(supportsRefraction(yes, CHROME)).toBe(true)
  })
  it('is false for Safari even if supports is true', () => {
    expect(supportsRefraction(yes, SAFARI)).toBe(false)
  })
  it('is false for Firefox', () => {
    expect(supportsRefraction(yes, FIREFOX)).toBe(false)
  })
  it('is false for iOS Chrome (CriOS)', () => {
    expect(supportsRefraction(yes, CRIOS)).toBe(false)
  })
  it('is false when Chrome but supports is false', () => {
    expect(supportsRefraction(no, CHROME)).toBe(false)
  })
  it('queries the url() backdrop-filter', () => {
    const calls: string[][] = []
    supportsRefraction((p, v) => (calls.push([p, v]), true), CHROME)
    expect(calls).toEqual([['backdrop-filter', 'url(#glass-refract)']])
  })
})
