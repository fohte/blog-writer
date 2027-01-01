import { err, ok, type Result } from 'neverthrow'
import { isAlias, isMap, isScalar, isSeq, type Pair, type YAMLMap } from 'yaml'

import type {
  FrontmatterFieldType,
  FrontmatterFieldValue,
} from '#article/frontmatter-fields'

function frontmatterScalarText(node: unknown): string | undefined {
  if (!isScalar(node) || node.value == null) return undefined
  if (typeof node.value === 'string') return node.value
  if (typeof node.source === 'string') return node.source
  if (
    typeof node.value === 'number' ||
    typeof node.value === 'boolean' ||
    typeof node.value === 'bigint'
  )
    return node.value.toString()
  return undefined
}

function containsAlias(node: unknown, anchor: string): boolean {
  if (isAlias(node)) return node.source === anchor
  if (isMap(node))
    return node.items.some(
      (pair) =>
        containsAlias(pair.key, anchor) || containsAlias(pair.value, anchor),
    )
  if (isSeq(node)) return node.items.some((item) => containsAlias(item, anchor))
  return false
}

function collectAnchors(node: unknown, anchors: Set<string>) {
  if (typeof node !== 'object' || node === null) return
  if ('anchor' in node && typeof node.anchor === 'string')
    anchors.add(node.anchor)
  if (isMap(node)) {
    for (const pair of node.items) {
      collectAnchors(pair.key, anchors)
      collectAnchors(pair.value, anchors)
    }
  } else if (isSeq(node)) {
    for (const item of node.items) collectAnchors(item, anchors)
  }
}

export function protectsReferencedFrontmatterValue(map: YAMLMap, pair: Pair) {
  const anchors = new Set<string>()
  collectAnchors(pair.value, anchors)
  return [...anchors].some((anchor) =>
    map.items
      .filter((item) => item !== pair)
      .some(
        (item) =>
          containsAlias(item.key, anchor) || containsAlias(item.value, anchor),
      ),
  )
}

export function readFrontmatterFieldValue(
  node: unknown,
  type: FrontmatterFieldType,
): Result<FrontmatterFieldValue, Error> {
  if (node == null || (isScalar(node) && node.value === null))
    return ok(undefined)
  if (type === 'list') {
    if (!isSeq(node))
      return err(new Error('YAML の値の形が項目の種類と合いません。'))
    const values: string[] = []
    for (const item of node.items) {
      if (!isScalar(item))
        return err(new Error('YAML の値の形が項目の種類と合いません。'))
      const value = frontmatterScalarText(item)
      if (value !== undefined && value.trim() !== '') values.push(value)
    }
    return ok(values)
  }
  if (!isScalar(node))
    return err(new Error('YAML の値の形が項目の種類と合いません。'))
  const value = frontmatterScalarText(node)
  return ok(value?.trim() === '' ? undefined : value)
}
