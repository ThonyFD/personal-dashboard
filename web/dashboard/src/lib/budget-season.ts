export const MONTH_NAMES: readonly string[] = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
]

export function isInSeason(activeMonths: number[] | null, yearMonth: string): boolean {
  return activeMonths === null || activeMonths.includes(Number(yearMonth.slice(5)))
}

export function seasonLabel(activeMonths: number[] | null): string | null {
  if (!activeMonths?.length) return null

  const months = [...new Set(activeMonths)].sort((a, b) => a - b).map((month) => MONTH_NAMES[month - 1])
  const last = months.pop()
  return `Solo ${months.length ? `${months.join(', ')} y ` : ''}${last}`
}

export function toggleMonth(months: number[], month: number): number[] {
  const selected = new Set(months)
  if (!selected.delete(month)) selected.add(month)
  return [...selected].sort((a, b) => a - b)
}

export function outOfSeason<T extends { categoryId: number; isActive: boolean; activeMonths: number[] | null }>(
  budgets: T[],
  yearMonth: string,
  statusCategoryIds?: ReadonlySet<number>,
): T[] {
  return budgets.filter((budget) =>
    budget.isActive && !statusCategoryIds?.has(budget.categoryId) && !isInSeason(budget.activeMonths, yearMonth),
  )
}

export function canSaveMonths(activeMonths: number[] | null): boolean {
  return activeMonths === null || activeMonths.length > 0
}
