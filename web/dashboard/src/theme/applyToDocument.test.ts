import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyToDocument } from './initAppearance'

// No DOM package in this repo: a minimal fake document is enough for the
// dataset and meta handling applyToDocument does.
function fakeDocument() {
  const metas: Array<{ name: string; content: string }> = []
  return {
    documentElement: { dataset: {} as Record<string, string | undefined> },
    head: {
      querySelector: () => metas[0] ?? null,
      appendChild: (m: { name: string; content: string }) => metas.push(m),
    },
    createElement: () => ({ name: '', content: '' }),
  }
}

describe('applyToDocument refraction toggle', () => {
  let doc: ReturnType<typeof fakeDocument>
  beforeEach(() => {
    doc = fakeDocument()
    vi.stubGlobal('document', doc)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('sets data-refraction for glass when refraction is supported', () => {
    applyToDocument('glass', 'dark', () => true)
    expect(doc.documentElement.dataset.refraction).toBe('on')
  })

  it('does not set it for glass when refraction is unsupported', () => {
    applyToDocument('glass', 'dark', () => false)
    expect(doc.documentElement.dataset).not.toHaveProperty('refraction')
  })

  it.each(['brand', 'nothing'] as const)('removes it when switching to %s', (skin) => {
    applyToDocument('glass', 'light', () => true)
    expect(doc.documentElement.dataset.refraction).toBe('on')
    applyToDocument(skin, 'light', () => true)
    expect(doc.documentElement.dataset).not.toHaveProperty('refraction')
    expect(doc.documentElement.dataset.skin).toBe(skin)
  })
})
