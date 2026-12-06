export function recurringCategoryLabel(categoryNames: readonly (string | null)[]): string {
  const [first] = categoryNames
  return categoryNames.every((name) => name === first) ? first || 'Uncategorized' : 'Varias categorías'
}
