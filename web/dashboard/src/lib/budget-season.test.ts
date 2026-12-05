import { describe, expect, it } from 'vitest'
import { canSaveMonths, isInSeason, outOfSeason, seasonLabel, toggleMonth } from './budget-season'

describe('isInSeason', () => {
  it('includes all-year budgets in any month', () => {
    expect(isInSeason(null, '2026-03')).toBe(true)
  })

  it('matches by month regardless of year', () => {
    expect(isInSeason([12], '2026-12')).toBe(true)
    expect(isInSeason([12], '2025-12')).toBe(true)
    expect(isInSeason([12], '2026-11')).toBe(false)
  })
})

describe('seasonLabel', () => {
  it('omits the label for all-year budgets', () => {
    expect(seasonLabel(null)).toBeNull()
  })

  it('formats the selected months in calendar order', () => {
    expect(seasonLabel([12])).toBe('Solo diciembre')
    expect(seasonLabel([12, 11])).toBe('Solo noviembre y diciembre')
    expect(seasonLabel([1, 2, 3])).toBe('Solo enero, febrero y marzo')
  })

  it('lists duplicate months only once', () => {
    expect(seasonLabel([12, 12])).toBe('Solo diciembre')
  })
})

describe('toggleMonth', () => {
  it('adds and removes months while preserving order', () => {
    expect(toggleMonth([12], 11)).toEqual([11, 12])
    expect(toggleMonth([11, 12], 12)).toEqual([11])
  })

  it('returns a sorted, unique selection without changing the original', () => {
    const months = [12, 3, 3]
    expect(toggleMonth(months, 11)).toEqual([3, 11, 12])
    expect(months).toEqual([12, 3, 3])
  })
})

describe('outOfSeason', () => {
  it('lists only active budgets that do not apply to the selected month', () => {
    const budgets = [
      { categoryId: 1, isActive: true, activeMonths: [12] },
      { categoryId: 2, isActive: false, activeMonths: [12] },
      { categoryId: 3, isActive: true, activeMonths: null },
    ]
    expect(outOfSeason(budgets, '2026-11')).toEqual([budgets[0]])
    expect(outOfSeason(budgets, '2025-12')).toEqual([])
  })

  it('excludes off-season budgets still displayed in the status rows', () => {
    const budgets = [
      { id: 1, categoryId: 10, isActive: true, activeMonths: [12] },
      { id: 2, categoryId: 20, isActive: true, activeMonths: [12] },
    ]
    expect(outOfSeason(budgets, '2026-11', new Set([10]))).toEqual([budgets[1]])
  })
})

describe('canSaveMonths', () => {
  it('allows all-year and selected months, but not an empty selection', () => {
    expect(canSaveMonths(null)).toBe(true)
    expect(canSaveMonths([12])).toBe(true)
    expect(canSaveMonths([])).toBe(false)
  })
})
