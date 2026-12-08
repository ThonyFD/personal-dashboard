import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { compositeOver, contrastRatio, parseTokenBlock } from './contrast'

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8')
const dark = parseTokenBlock(css, ':root')
const light = { ...parseTokenBlock(css, ':root[data-variant="light"]') }

describe('contrastRatio', () => {
  it('computes extremes', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5)
    expect(contrastRatio('#777777', '#777777')).toBe(1)
  })
  it('accepts short hex and rgba composited over the second argument', () => {
    expect(contrastRatio('#FFF', '#000')).toBeCloseTo(21, 5)
    expect(contrastRatio('rgba(255, 255, 255, 1)', '#000000')).toBeCloseTo(21, 5)
    expect(contrastRatio('rgba(255, 255, 255, 0)', '#000000')).toBe(1)
  })
})

const nothingDark = parseTokenBlock(css, ':root[data-skin="nothing"]')
const nothingLight = parseTokenBlock(css, ':root[data-skin="nothing"][data-variant="light"]')

const glassDark = parseTokenBlock(css, ':root[data-skin="glass"]')
const glassLight = parseTokenBlock(css, ':root[data-skin="glass"][data-variant="light"]')

const variants: Array<[string, Record<string, string>]> = [
  ['brand dark', dark],
  ['brand light', light],
  ['nothing dark', nothingDark],
  ['nothing light', nothingLight],
  ['glass dark', glassDark],
  ['glass light', glassLight],
]

describe.each(variants)('%s tokens', (_name, t) => {
  const c = (fg: string, bg: string) => {
    const base = /^rgba/i.test(t[bg]) ? compositeOver(t[bg], t['--c-bg']) : t[bg]
    return contrastRatio(t[fg], base)
  }
  it('text tokens meet 4.5:1', () => {
    expect(c('--c-text', '--c-bg')).toBeGreaterThanOrEqual(4.5)
    expect(c('--c-text-2', '--c-bg')).toBeGreaterThanOrEqual(4.5)
    expect(c('--c-text', '--c-surface')).toBeGreaterThanOrEqual(4.5)
  })
  it('tertiary text meets 3:1', () => {
    expect(c('--c-text-3', '--c-bg')).toBeGreaterThanOrEqual(3)
  })
  it.each(['--c-primary', '--c-green', '--c-negative', '--c-warning'])('%s meets 3:1 on bg', (k) => {
    expect(c(k, '--c-bg')).toBeGreaterThanOrEqual(3)
  })
  it('on-accent over primary meets 4.5:1', () => {
    expect(c('--c-on-accent', '--c-primary')).toBeGreaterThanOrEqual(4.5)
  })
  it('on-accent over green and negative meets 4.5:1', () => {
    expect(c('--c-on-accent', '--c-green')).toBeGreaterThanOrEqual(4.5)
    expect(c('--c-on-accent', '--c-negative')).toBeGreaterThanOrEqual(4.5)
  })
  it('negative text meets 4.5:1 on bg', () => {
    expect(c('--c-negative', '--c-bg')).toBeGreaterThanOrEqual(4.5)
  })
  it('green text meets 4.5:1 on bg and surface', () => {
    expect(c('--c-green', '--c-bg')).toBeGreaterThanOrEqual(4.5)
    expect(c('--c-green', '--c-surface')).toBeGreaterThanOrEqual(4.5)
  })
})

describe('variant parity', () => {
  it('every dark token exists in light', () => {
    for (const k of Object.keys(dark)) expect(light, k).toHaveProperty(k)
  })
  it('every brand dark token exists in both nothing blocks', () => {
    for (const k of Object.keys(dark)) {
      expect(nothingDark, k).toHaveProperty(k)
      expect(nothingLight, k).toHaveProperty(k)
    }
  })
  it('every brand dark token exists in both glass blocks', () => {
    for (const k of Object.keys(dark)) {
      expect(glassDark, k).toHaveProperty(k)
      expect(glassLight, k).toHaveProperty(k)
    }
  })
  it('brand blocks define the font tokens', () => {
    for (const t of [dark, light]) {
      for (const k of ['--f-display', '--f-numeric', '--f-label']) expect(t, k).toHaveProperty(k)
    }
  })
})

describe('compositeOver', () => {
  it('composites rgba over an opaque base', () => {
    expect(compositeOver('rgba(255, 255, 255, 0.5)', '#000000')).toBe('#808080')
  })
  it('passes opaque hex through', () => {
    expect(compositeOver('#123456', '#000000')).toBe('#123456')
  })
})

describe.each([
  ['glass dark', glassDark],
  ['glass light', glassLight],
])('%s translucent surface contrast', (_name, t) => {
  describe.each(['--c-surface', '--c-surface-raised'])('%s', (surface) => {
    describe.each(['--c-bg', '--c-backdrop-1', '--c-backdrop-2', '--c-backdrop-3'])('over %s', (base) => {
      const s = compositeOver(t[surface], t[base])
      it('text tokens meet 4.5:1', () => {
        expect(contrastRatio(t['--c-text'], s)).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(t['--c-text-2'], s)).toBeGreaterThanOrEqual(4.5)
      })
      it('tertiary text meets 3:1', () => {
        expect(contrastRatio(t['--c-text-3'], s)).toBeGreaterThanOrEqual(3)
      })
      it('negative and green (money text) meet 4.5:1', () => {
        expect(contrastRatio(t['--c-negative'], s)).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(t['--c-green'], s)).toBeGreaterThanOrEqual(4.5)
      })
    })
  })
  describe('--c-surface-solid fallback', () => {
    const s = t['--c-surface-solid']
    it('text, secondary text, negative and green meet 4.5:1', () => {
      for (const k of ['--c-text', '--c-text-2', '--c-negative', '--c-green']) {
        expect(contrastRatio(t[k], s), k).toBeGreaterThanOrEqual(4.5)
      }
    })
    it('tertiary text meets 3:1', () => {
      expect(contrastRatio(t['--c-text-3'], s)).toBeGreaterThanOrEqual(3)
    })
  })
  it('chart-4 equals negative', () => {
    expect(t['--c-chart-4']).toBe(t['--c-negative'])
  })
})

describe('glass dark chart', () => {
  it('chart-7 equals muted', () => {
    expect(glassDark['--c-chart-7']).toBe(glassDark['--c-muted'])
  })
})

describe('overlay token', () => {
  it.each([
    ['brand dark', dark],
    ['brand light', light],
    ['nothing dark', nothingDark],
    ['nothing light', nothingLight],
  ])('%s overlay equals surface', (_name, t) => {
    expect(t['--c-overlay']).toBe(t['--c-surface'])
  })
  it.each([
    ['glass dark', glassDark],
    ['glass light', glassLight],
  ])('%s overlay is the opaque solid surface', (_name, t) => {
    expect(t['--c-overlay']).toBe(t['--c-surface-solid'])
  })
})
