import type { FrontmatterFieldType } from '#article/frontmatter-fields'

const fieldOrder: Record<FrontmatterFieldType, number> = {
  text: 0,
  list: 1,
  image: 2,
}

export function sortFields<T extends { type: FrontmatterFieldType }>(
  fields: T[],
): T[] {
  return fields
    .map((field, index) => ({ field, index }))
    .sort(
      (left, right) =>
        fieldOrder[left.field.type] - fieldOrder[right.field.type] ||
        left.index - right.index,
    )
    .map(({ field }) => field)
}
