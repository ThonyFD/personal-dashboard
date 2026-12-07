import { describe, expect, it } from 'vitest'
import { recurringCategoryLabel } from './recurring-category'

describe('recurringCategoryLabel', () => {
  it('shows the shared effective category name', () => {
    expect(recurringCategoryLabel(['Compras', 'Compras'])).toBe('Compras')
  })

  it('keeps the uncategorized fallback when all members lack a category', () => {
    expect(recurringCategoryLabel([null, null])).toBe('Uncategorized')
  })

  it('shows the mixed label for differing names or missing categories', () => {
    expect(recurringCategoryLabel(['Navidad', 'Compras'])).toBe('Varias categorías')
    expect(recurringCategoryLabel(['Compras', null])).toBe('Varias categorías')
  })
})
