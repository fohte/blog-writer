import { err, ok, type Result } from 'neverthrow'
import {
  CST,
  isMap,
  isScalar,
  type Pair,
  parseDocument,
  Parser,
  type YAMLMap,
} from 'yaml'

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

function isCstToken(value: unknown): value is CST.Token {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof value.type === 'string' &&
    'offset' in value &&
    typeof value.offset === 'number'
  )
}

function* walkCstTokens(value: unknown): Generator<CST.Token> {
  if (Array.isArray(value)) {
    for (const child of value) yield* walkCstTokens(child)
    return
  }
  if (typeof value !== 'object' || value === null) return

  if (isCstToken(value)) yield value

  for (const child of Object.values(value)) yield* walkCstTokens(child)
}

function getYamlErrorLine(
  source: string,
  error: {
    code: string
    pos: [number, number]
    linePos?: [{ line: number }, { line: number }?]
  },
) {
  const parserLine = error.linePos?.[0].line ?? lineAt(source, error.pos[0])
  if (error.code === 'DUPLICATE_KEY') return parserLine

  const errorOffset = error.pos[0]
  const errorLine = error.linePos?.[0].line ?? lineAt(source, errorOffset)
  for (const document of new Parser().parse(source)) {
    for (const token of walkCstTokens(document)) {
      if (token.offset > errorOffset) continue
      if (token.type === 'flow-collection' && token.end.length === 0)
        return lineAt(source, token.offset)
      if (
        token.type === 'single-quoted-scalar' ||
        token.type === 'double-quoted-scalar'
      ) {
        const quote = token.source[0]
        const isClosed =
          quote !== undefined &&
          token.source.length > 1 &&
          token.source.endsWith(quote)
        const errorFollowsMultilineQuote =
          token.source.includes('\n') &&
          lineAt(source, token.offset + token.source.length) === errorLine
        if (!isClosed || errorFollowsMultilineQuote)
          return lineAt(source, token.offset)
      }
    }
  }
  return parserLine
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
