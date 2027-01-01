import { err, ok, type Result } from 'neverthrow'
import { isMap, isScalar, type Pair, parseDocument, type YAMLMap } from 'yaml'

import type {
  FrontmatterFieldType,
  FrontmatterFieldValue,
} from '#article/frontmatter-fields'
import {
  protectsReferencedFrontmatterValue,
  readFrontmatterFieldValue,
} from '#article/frontmatter-yaml'

type FrontmatterField = { key: string; type: FrontmatterFieldType }

export type FrontmatterFieldReadError =
  | {
      kind: 'yaml'
      reason: 'syntax' | 'root' | 'duplicate' | 'referenced-value'
      line: number
      message: string
    }
  | {
      kind: 'field-type'
      key: string
      fieldType: FrontmatterFieldType
      line: number
      message: string
    }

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

function unclosedValueStart(source: string, errorOffset: number) {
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
      if (char === "'" && source[index + 1] === "'") index += 1
      else if (char === "'") quote = undefined
      continue
    }
    if (quote === 'double') {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') quote = undefined
      continue
    }
    if (char === '#' && (index === 0 || /\s/u.test(source[index - 1] ?? ''))) {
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
  const unclosedStart = quote !== undefined ? quoteStart : stack[0]?.index
  return unclosedStart !== undefined && unclosedStart <= errorOffset
    ? unclosedStart
    : undefined
}

function getYamlErrorLine(
  source: string,
  error: {
    code: string
    pos: [number, number]
    linePos?: [{ line: number }, { line: number }?]
  },
) {
  const unmatchedStart =
    error.code === 'DUPLICATE_KEY'
      ? undefined
      : unclosedValueStart(source, error.pos[0])
  return unmatchedStart === undefined
    ? (error.linePos?.[0].line ?? lineAt(source, error.pos[0]))
    : lineAt(source, unmatchedStart)
}

function yamlError(
  reason: Extract<FrontmatterFieldReadError, { kind: 'yaml' }>['reason'],
  line: number,
  message: string,
): FrontmatterFieldReadError {
  return { kind: 'yaml', reason, line, message }
}

function findPair(map: YAMLMap, key: string): Pair | undefined {
  return map.items.find((pair) => isScalar(pair.key) && pair.key.value === key)
}

export function readFrontmatterFields(
  source: string,
  fields: FrontmatterField[],
): Result<Record<string, FrontmatterFieldValue>, FrontmatterFieldReadError> {
  if (source.trim() === '')
    return ok(Object.fromEntries(fields.map(({ key }) => [key, undefined])))
  const document = parseDocument(source)
  const parseError = document.errors[0]
  if (parseError !== undefined) {
    const isDuplicate = parseError.code === 'DUPLICATE_KEY'
    const line = getYamlErrorLine(source, parseError)
    if (isDuplicate)
      return err(yamlError('duplicate', line, '同じ YAML キーが複数あります。'))
    return err(yamlError('syntax', line, '保存されている YAML を読めません。'))
  }

  const root = document.contents
  if (
    root == null ||
    (isScalar(root) && root.value === null && root.source === '')
  )
    return ok(Object.fromEntries(fields.map(({ key }) => [key, undefined])))
  if (!isMap(root) || root.flow === true) {
    return err(
      yamlError(
        'root',
        lineAt(source, nodeStart(root) ?? 0),
        'YAML の最上位が block 形式の map ではありません。',
      ),
    )
  }

  const values: Record<string, FrontmatterFieldValue> = {}
  for (const field of fields) {
    const matching = root.items.filter(
      (pair) => isScalar(pair.key) && pair.key.value === field.key,
    )
    if (matching.length > 1) {
      const duplicate = matching[1]
      return err(
        yamlError(
          'duplicate',
          lineAt(source, nodeStart(duplicate?.key) ?? 0),
          '同じ YAML キーが複数あります。',
        ),
      )
    }

    const pair = findPair(root, field.key)
    if (pair !== undefined && protectsReferencedFrontmatterValue(root, pair))
      return err(
        yamlError(
          'referenced-value',
          lineAt(source, nodeStart(pair.key) ?? 0),
          '別の YAML キーがこの値を参照しています。',
        ),
      )

    const value = readFrontmatterFieldValue(pair?.value, field.type)
    if (value.isErr())
      return err({
        kind: 'field-type',
        key: field.key,
        fieldType: field.type,
        line: lineAt(source, nodeStart(pair?.value) ?? 0),
        message: 'YAML の値の形が項目の種類と合いません。',
      })
    values[field.key] = value.value
  }
  return ok(values)
}
