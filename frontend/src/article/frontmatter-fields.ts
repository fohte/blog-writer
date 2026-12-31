import { err, ok, type Result } from 'neverthrow'
import {
  isAlias,
  isMap,
  isScalar,
  isSeq,
  type Pair,
  parseDocument,
  type Scalar,
  stringify,
  type YAMLMap,
} from 'yaml'

export type FrontmatterFieldType = 'text' | 'list' | 'image'
export type FrontmatterFieldValue = string | string[] | undefined

export type FrontmatterField = {
  key: string
  type: FrontmatterFieldType
}

const stringifyOptions = {
  defaultStringType: 'QUOTE_SINGLE' as const,
  lineWidth: 0,
  flowCollectionPadding: false,
}

function parseMap(source: string) {
  if (source.trim() === '') return ok(undefined)
  const document = parseDocument(source)
  if (document.errors.length > 0)
    return err(new Error('保存されている YAML を読めません。'))
  if (!isMap(document.contents) || document.contents.flow === true)
    return err(new Error('YAML の最上位が block 形式の map ではありません。'))
  return ok({ map: document.contents })
}

function findPair(map: YAMLMap, key: string): Result<Pair | undefined, Error> {
  const matching = map.items.filter(
    (pair) => isScalar(pair.key) && pair.key.value === key,
  )
  if (matching.length > 1)
    return err(new Error('同じ YAML キーが複数あります。'))
  return ok(matching[0])
}

function nodeRange(node: unknown): [number, number, number] | undefined {
  if (typeof node !== 'object' || node === null || !('range' in node))
    return undefined
  const range = node.range
  return Array.isArray(range) &&
    range.length >= 3 &&
    typeof range[0] === 'number' &&
    typeof range[1] === 'number' &&
    typeof range[2] === 'number'
    ? [range[0], range[1], range[2]]
    : undefined
}

function scalarText(node: Scalar): string | undefined {
  if (node.value == null) return undefined
  return typeof node.value === 'string'
    ? node.value
    : typeof node.source === 'string'
      ? node.source
      : typeof node.value === 'number' ||
          typeof node.value === 'boolean' ||
          typeof node.value === 'bigint'
        ? node.value.toString()
        : undefined
}

function readValue(pair: Pair | undefined, type: FrontmatterFieldType) {
  const node = pair?.value
  if (node == null || (isScalar(node) && node.value === null))
    return ok(undefined)
  if (type === 'list') {
    if (!isSeq(node))
      return err(new Error('YAML の値の形が項目の種類と合いません。'))
    const values: string[] = []
    for (const item of node.items) {
      if (!isScalar(item))
        return err(new Error('YAML の値の形が項目の種類と合いません。'))
      const value = scalarText(item)
      if (value !== undefined && value.trim() !== '') values.push(value)
    }
    return ok(values)
  }
  if (!isScalar(node))
    return err(new Error('YAML の値の形が項目の種類と合いません。'))
  const value = scalarText(node)
  return ok(value?.trim() === '' ? undefined : value)
}

export function readFrontmatterFields(
  source: string,
  fields: FrontmatterField[],
): Result<Record<string, FrontmatterFieldValue>, Error> {
  const parsed = parseMap(source)
  if (parsed.isErr()) return err(parsed.error)
  if (parsed.value === undefined)
    return ok(Object.fromEntries(fields.map(({ key }) => [key, undefined])))

  const values: Record<string, FrontmatterFieldValue> = {}
  for (const field of fields) {
    const pair = findPair(parsed.value.map, field.key)
    if (pair.isErr()) return err(pair.error)
    const value = readValue(pair.value, field.type)
    if (value.isErr()) return err(value.error)
    values[field.key] = value.value
  }
  return ok(values)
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

function protectsAnchoredValue(map: YAMLMap, pair: Pair) {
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

function renderString(value: string) {
  return stringify(
    value,
    value.includes('\n')
      ? {
          ...stringifyOptions,
          defaultStringType: 'QUOTE_DOUBLE',
          doubleQuotedAsJSON: true,
        }
      : stringifyOptions,
  ).trimEnd()
}

function renderValue(value: string | string[], type: FrontmatterFieldType) {
  if (type !== 'list')
    return typeof value === 'string' ? renderString(value) : ''
  if (!Array.isArray(value)) return ''
  return `\n${value.map((item) => `  - ${renderString(item)}`).join('\n')}`
}

function renderBlockListItems(value: string[], indentation: string) {
  return value
    .map(
      (item, index) =>
        `${index === 0 ? '' : indentation}- ${renderString(item)}`,
    )
    .join('\n')
}

function renderFlowList(value: string[]) {
  return `[${value.map(renderString).join(', ')}]`
}

function normalizeValue(
  value: FrontmatterFieldValue,
  type: FrontmatterFieldType,
): string | string[] | undefined {
  if (type === 'list') {
    if (!Array.isArray(value)) return undefined
    const normalized = [
      ...new Set(value.map((item) => item.trim()).filter(Boolean)),
    ]
    return normalized.length === 0 ? undefined : normalized
  }
  if (typeof value !== 'string') return undefined
  const normalized = value.trim()
  return normalized === '' ? undefined : normalized
}

function valuesEqual(
  left: string | string[] | undefined,
  right: string | string[] | undefined,
) {
  if (left === undefined || right === undefined) return left === right
  if (Array.isArray(left) && Array.isArray(right))
    return (
      left.length === right.length &&
      left.every((value, index) => value === right[index])
    )
  return typeof left === 'string' && typeof right === 'string' && left === right
}

export function updateFrontmatterField(
  source: string,
  field: FrontmatterField,
  nextValue: FrontmatterFieldValue,
): Result<string, Error> {
  const parsed = parseMap(source)
  if (parsed.isErr()) return err(parsed.error)
  const value = normalizeValue(nextValue, field.type)
  if (parsed.value === undefined) {
    return value === undefined
      ? ok(source)
      : ok(
          `${source}${source.endsWith('\n') || source === '' ? '' : '\n'}${field.key}${field.type === 'list' ? ':' : ': '}${renderValue(value, field.type)}\n`,
        )
  }

  const pairResult = findPair(parsed.value.map, field.key)
  if (pairResult.isErr()) return err(pairResult.error)
  const pair = pairResult.value
  if (pair !== undefined) {
    const existingValue = readValue(pair, field.type)
    if (existingValue.isErr()) return err(existingValue.error)
    if (valuesEqual(normalizeValue(existingValue.value, field.type), value))
      return ok(source)
    if (protectsAnchoredValue(parsed.value.map, pair))
      return err(new Error('別の YAML キーがこの値を参照しています。'))
  }

  if (pair === undefined) {
    if (value === undefined) return ok(source)
    return ok(
      `${source}${source.endsWith('\n') ? '' : '\n'}${field.key}${field.type === 'list' ? ':' : ': '}${renderValue(value, field.type)}\n`,
    )
  }

  if (value === undefined) {
    const keyRange = nodeRange(pair.key)
    const keyStart = keyRange?.[0]
    const valueRange = nodeRange(pair.value)
    if (keyStart === undefined)
      return err(new Error('YAML の項目位置を特定できません。'))
    const valueIsPresent =
      valueRange !== undefined && valueRange[0] !== valueRange[1]
    const lineEnd = valueIsPresent ? -1 : source.indexOf('\n', keyStart)
    const deleteEnd = valueIsPresent
      ? valueRange[2]
      : lineEnd === -1
        ? source.length
        : lineEnd + 1
    return ok(`${source.slice(0, keyStart)}${source.slice(deleteEnd)}`)
  }

  const node = pair.value
  const range = nodeRange(node)
  if (range === undefined || range[0] === range[1]) {
    const keyEnd = nodeRange(pair.key)?.[1]
    if (keyEnd === undefined)
      return err(new Error('YAML の項目位置を特定できません。'))
    const lineEnd = source.indexOf('\n', keyEnd)
    const colon = source.indexOf(':', keyEnd)
    if (colon < 0 || (lineEnd !== -1 && colon > lineEnd))
      return err(new Error('YAML の項目位置を特定できません。'))
    let insertAt = colon + 1
    while (source[insertAt] === ' ') insertAt += 1
    const hasComment = source[insertAt] === '#'
    const renderedValue =
      field.type === 'list' && hasComment && Array.isArray(value)
        ? renderFlowList(value)
        : renderValue(value, field.type)
    return ok(
      `${source.slice(0, colon + 1)}${field.type === 'list' && !hasComment ? '' : ' '}${renderedValue}${hasComment ? ' ' : ''}${source.slice(insertAt)}`,
    )
  }

  const [valueStart, valueEnd] = range
  const sourceLineStart = source.lastIndexOf('\n', valueStart - 1) + 1
  const beforeValueOnLine = source.slice(sourceLineStart, valueStart)
  const valueSource = source.slice(valueStart, valueEnd)
  const renderedValue = renderValue(value, field.type)
  const renderedScalar =
    field.type !== 'list' &&
    /^[|>]/.test(valueSource.trimStart()) &&
    valueSource.endsWith('\n')
      ? `${renderedValue}\n`
      : renderedValue
  const rendered =
    field.type === 'list' && Array.isArray(value)
      ? /^\s*$/.test(beforeValueOnLine)
        ? `${renderBlockListItems(value, beforeValueOnLine)}${valueSource.endsWith('\n') ? '\n' : ''}`
        : renderFlowList(value)
      : renderedScalar
  return ok(
    `${source.slice(0, valueStart)}${rendered}${source.slice(valueEnd)}`,
  )
}
