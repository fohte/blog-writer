import {
  isAlias,
  isMap,
  isScalar,
  isSeq,
  type Pair,
  parseDocument,
  type YAMLMap,
} from 'yaml'

import type { FrontmatterFieldValue } from '#article/frontmatter-fields'
import type { ExportDestination } from '#lib/article-export-api'

type FrontmatterField = ExportDestination['frontmatter_fields'][number]

export type PublishFrontmatterIssue =
  | { kind: 'yaml'; line: number }
  | { kind: 'text'; label: string }
  | { kind: 'list'; label: string }

export type PublishFrontmatterRead =
  | { ok: true; values: Record<string, FrontmatterFieldValue> }
  | { ok: false; issue: PublishFrontmatterIssue }

function lineAt(source: string, index: number) {
  return source.slice(0, index).split('\n').length
}

function nodeStart(node: unknown) {
  if (typeof node !== 'object' || node === null || !('range' in node))
    return undefined
  const range = node.range
  return Array.isArray(range) && typeof range[0] === 'number'
    ? range[0]
    : undefined
}

function unmatchedValueStart(source: string): number | undefined {
  const stack: Array<{ char: string; index: number }> = []
  let quote: 'single' | 'double' | undefined
  let quoteStart = -1
  let escaped = false
  let comment = false

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]
    if (char === undefined) continue
    if (comment) {
      if (char === '\n') comment = false
      continue
    }
    if (quote === 'single') {
      if (char === "'" && source[index + 1] === "'") {
        index += 1
      } else if (char === "'") {
        quote = undefined
      }
      continue
    }
    if (quote === 'double') {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') quote = undefined
      continue
    }
    if (char === '#') {
      comment = true
      continue
    }
    if (char === "'") {
      quote = 'single'
      quoteStart = index
    } else if (char === '"') {
      quote = 'double'
      quoteStart = index
    } else if (char === '[' || char === '{') {
      stack.push({ char, index })
    } else if (char === ']' || char === '}') {
      const opening = char === ']' ? '[' : '{'
      if (stack.at(-1)?.char === opening) stack.pop()
    }
  }
  if (quote !== undefined) return quoteStart
  return stack[0]?.index
}

function findNodeStartingAtError(
  node: unknown,
  offset: number,
): number | undefined {
  if (typeof node !== 'object' || node === null || !('range' in node))
    return undefined
  const range = node.range
  if (
    !Array.isArray(range) ||
    typeof range[0] !== 'number' ||
    typeof range[1] !== 'number' ||
    offset < range[0] ||
    offset > range[1]
  )
    return undefined
  const children: unknown[] = []
  if (isMap(node))
    node.items.forEach((pair) => children.push(pair.key, pair.value))
  else if (isSeq(node)) children.push(...node.items)
  const childStarts = children
    .map((child) => findNodeStartingAtError(child, offset))
    .filter((value): value is number => value !== undefined)
  return childStarts[0] ?? range[0]
}

function getYamlErrorLine(
  source: string,
  error: { pos?: [number, number] },
  root: unknown,
) {
  const offset = error.pos?.[0] ?? 0
  const nodeStart = findNodeStartingAtError(root, offset)
  if (nodeStart !== undefined) return lineAt(source, nodeStart)
  const unmatchedStart = unmatchedValueStart(source)
  if (unmatchedStart !== undefined) return lineAt(source, unmatchedStart)
  return lineAt(source, offset)
}

function scalarText(node: unknown): string | undefined {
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

function hasReferencedAnchor(map: YAMLMap, pair: Pair) {
  const anchors = new Set<string>()
  const collect = (node: unknown): void => {
    if (typeof node !== 'object' || node === null) return
    if ('anchor' in node && typeof node.anchor === 'string')
      anchors.add(node.anchor)
    if (isMap(node))
      node.items.forEach((item) => {
        collect(item.key)
        collect(item.value)
      })
    else if (isSeq(node)) node.items.forEach(collect)
  }
  collect(pair.value)
  return [...anchors].some((anchor) =>
    map.items
      .filter((item) => item !== pair)
      .some(
        (item) =>
          containsAlias(item.key, anchor) || containsAlias(item.value, anchor),
      ),
  )
}

function readField(
  source: string,
  map: YAMLMap,
  field: FrontmatterField,
):
  | { ok: true; value: FrontmatterFieldValue }
  | { ok: false; issue: PublishFrontmatterIssue } {
  const pairs = map.items.filter(
    (pair) => isScalar(pair.key) && pair.key.value === field.key,
  )
  if (pairs.length === 0) return { ok: true, value: undefined }
  const pair = pairs[0]
  if (pair === undefined) return { ok: true, value: undefined }
  if (hasReferencedAnchor(map, pair))
    return {
      ok: false,
      issue: {
        kind: 'yaml',
        line:
          nodeStart(pair.key) === undefined
            ? 1
            : lineAt(source, nodeStart(pair.key) ?? 0),
      },
    }
  const invalid = () => ({
    ok: false as const,
    issue: {
      kind: field.type === 'list' ? ('list' as const) : ('text' as const),
      label: field.label,
    },
  })
  const node = pair.value
  if (node == null || (isScalar(node) && node.value == null))
    return { ok: true, value: undefined }
  if (field.type === 'list') {
    if (!isSeq(node)) return invalid()
    const values: string[] = []
    for (const item of node.items) {
      if (!isScalar(item)) return invalid()
      const value = scalarText(item)
      if (value !== undefined && value.trim() !== '') values.push(value)
    }
    return { ok: true, value: values }
  }
  if (!isScalar(node)) return invalid()
  const value = scalarText(node)
  return { ok: true, value: value?.trim() === '' ? undefined : value }
}

export function readPublishFrontmatterFields(
  source: string,
  fields: FrontmatterField[],
): PublishFrontmatterRead {
  if (fields.length === 0) return { ok: true, values: {} }
  const document = parseDocument(source)
  const parseError = document.errors[0]
  if (parseError !== undefined)
    return {
      ok: false,
      issue: {
        kind: 'yaml',
        line: getYamlErrorLine(source, parseError, document.contents),
      },
    }
  const root = document.contents
  if (root == null || (isScalar(root) && root.value === null))
    return {
      ok: true,
      values: Object.fromEntries(fields.map(({ key }) => [key, undefined])),
    }
  if (!isMap(root) || root.flow === true)
    return { ok: false, issue: { kind: 'yaml', line: 1 } }

  const values: Record<string, FrontmatterFieldValue> = {}
  for (const field of fields) {
    const matching = root.items.filter(
      (pair) => isScalar(pair.key) && pair.key.value === field.key,
    )
    if (matching.length > 1) {
      const second = matching[1]
      const line = second === undefined ? undefined : nodeStart(second.key)
      return {
        ok: false,
        issue: {
          kind: 'yaml',
          line: line === undefined ? 1 : lineAt(source, line),
        },
      }
    }
    const result = readField(source, root, field)
    if (!result.ok) return result
    values[field.key] = result.value
  }
  return { ok: true, values }
}
