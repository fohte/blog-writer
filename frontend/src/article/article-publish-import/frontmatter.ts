import { isMap, isScalar, isSeq, parseDocument } from 'yaml'

import type {
  ArticlePublishImportChange,
  ArticlePublishImportChoice,
} from '#article/article-publish-import/types'

type FieldValue = {
  readonly marker: typeof fieldValueMarker
  readonly value: unknown
  readonly comments: string[]
  readonly source: string
  readonly pair: YamlPair
}

type YamlPair = { key: unknown; value: unknown }
type SourceEdit = { start: number; end: number; replacement: string }

const fieldValueMarker = Symbol('frontmatter-field-value')

function isFieldValue(value: unknown): value is FieldValue {
  return (
    typeof value === 'object' &&
    value !== null &&
    'marker' in value &&
    value.marker === fieldValueMarker
  )
}

function unwrap(value: unknown): unknown {
  return isFieldValue(value) ? value.value : value
}

function collectComments(node: unknown, comments: string[] = []): string[] {
  if (typeof node !== 'object' || node === null) return comments
  if ('commentBefore' in node && typeof node.commentBefore === 'string')
    comments.push(node.commentBefore)
  if ('comment' in node && typeof node.comment === 'string')
    comments.push(node.comment)
  if ('key' in node && 'value' in node) {
    collectComments(node.key, comments)
    collectComments(node.value, comments)
    return comments
  }
  if (isMap(node)) {
    for (const pair of node.items) {
      collectComments(pair.key, comments)
      collectComments(pair.value, comments)
    }
  } else if (isSeq(node)) {
    for (const item of node.items) collectComments(item, comments)
  }
  return comments
}

function parseEntries(source: string) {
  const document = parseDocument(source)
  if (document.errors.length > 0) return undefined
  if (document.contents != null && !isMap(document.contents)) return undefined
  const entries = new Map<string, FieldValue>()
  const pairs = isMap(document.contents) ? document.contents.items : []
  for (const [index, pair] of pairs.entries()) {
    if (!isScalar(pair.key) || typeof pair.key.value !== 'string')
      return undefined
    const key = pair.key.value
    const comments = collectComments(pair)
    if (index === pairs.length - 1 && typeof document.comment === 'string')
      comments.push(document.comment)
    const value: unknown = pair.value?.toJSON()
    entries.set(key, {
      marker: fieldValueMarker,
      value,
      comments,
      source,
      pair,
    } satisfies FieldValue)
  }
  return { document, entries }
}

export function mapEntries(source: string): Map<string, unknown> | undefined {
  const parsed = parseEntries(source)
  if (parsed === undefined) return undefined
  return new Map(
    [...parsed.entries].map(([key, value]) => [
      key,
      key === 'title' ? unwrap(value) : value,
    ]),
  )
}

function stableString(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableString).join(',')}]`
  if (typeof value === 'object' && value !== null) {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableString(item)}`)
      .join(',')}}`
  }
  if (value === undefined) return 'undefined'
  if (typeof value === 'bigint') return `${String(value)}n`
  if (typeof value === 'symbol' || typeof value === 'function')
    return String(value)
  return JSON.stringify(value)
}

export function sameValue(left: unknown, right: unknown): boolean {
  const leftValue = unwrap(left)
  const rightValue = unwrap(right)
  if (stableString(leftValue) !== stableString(rightValue)) return false
  const leftIsFieldValue = isFieldValue(left)
  const rightIsFieldValue = isFieldValue(right)
  if (leftIsFieldValue !== rightIsFieldValue) {
    if (leftIsFieldValue) return left.comments.length === 0
    if (rightIsFieldValue) return right.comments.length === 0
    return true
  }
  if (!leftIsFieldValue || !rightIsFieldValue) return true
  return stableString(left.comments) === stableString(right.comments)
}

export function renderedValue(value: unknown): string | undefined {
  if (isFieldValue(value)) {
    const rendered = renderedValue(value.value)
    if (value.comments.length === 0) return rendered
    return [
      ...(rendered === undefined ? [] : [rendered]),
      ...value.comments.flatMap((comment) =>
        comment.split(/\r?\n/u).map((line) => `#${line}`),
      ),
    ].join('\n')
  }
  if (value === undefined) return undefined
  if (typeof value === 'string') return value
  return JSON.stringify(value, null, 2)
}

export function topLevelFieldLabel(
  key: string,
  fields: { key: string; label: string }[],
): string {
  return fields.find((field) => field.key === key)?.label ?? key
}

export function getImportDecision(
  githubValue: unknown,
  bodyValue: unknown,
  baselineValue: unknown,
  hasBaseline: boolean,
  choice?: ArticlePublishImportChoice,
) {
  const githubChanged = !hasBaseline || !sameValue(githubValue, baselineValue)
  const bodyChanged = hasBaseline && !sameValue(bodyValue, baselineValue)
  const conflict =
    githubChanged && bodyChanged && !sameValue(githubValue, bodyValue)
  const side = conflict
    ? (choice ?? 'github')
    : bodyChanged && !githubChanged
      ? 'body'
      : 'github'
  return { githubChanged, bodyChanged, conflict, side }
}

export function makeFieldChange(
  id: string,
  label: string,
  kind: ArticlePublishImportChange['kind'],
  githubValue: unknown,
  bodyValue: unknown,
  baselineValue: unknown,
  hasBaseline: boolean,
): ArticlePublishImportChange | undefined {
  const decision = getImportDecision(
    githubValue,
    bodyValue,
    baselineValue,
    hasBaseline,
  )
  if (!decision.githubChanged || sameValue(githubValue, bodyValue))
    return undefined
  return {
    id,
    label,
    kind,
    githubValue: renderedValue(githubValue),
    bodyValue: renderedValue(bodyValue),
    conflict: decision.conflict,
  }
}

export function replaceTitleTemplate(
  frontmatter: string,
  titleIsTemplate: boolean,
): string {
  if (!titleIsTemplate) return frontmatter
  const document = parseDocument(frontmatter)
  if (document.errors.length === 0 && isMap(document.contents)) {
    const pair = document.contents.items.find(
      (item) => isScalar(item.key) && item.key.value === 'title',
    )
    const range = nodeRange(pair?.value)
    if (range !== undefined) {
      return `${frontmatter.slice(0, range[0])}{{ title }}${frontmatter.slice(range[1])}`
    }
  }
  return frontmatter.replace(
    /^(title:[ \t]*)([^\r\n]*?)([ \t]*(?:#.*)?)$/m,
    '$1{{ title }}$3',
  )
}

function nodeRange(node: unknown): [number, number, number] | undefined {
  if (typeof node !== 'object' || node === null || !('range' in node))
    return undefined
  const range: unknown = Reflect.get(node, 'range')
  return isRangeTriple(range) ? range : undefined
}

function isRangeTriple(value: unknown): value is [number, number, number] {
  if (!Array.isArray(value) || value.length !== 3) return false
  const start: unknown = value.at(0)
  const valueEnd: unknown = value.at(1)
  const nodeEnd: unknown = value.at(2)
  return (
    typeof start === 'number' &&
    typeof valueEnd === 'number' &&
    typeof nodeEnd === 'number'
  )
}

function pairRange(pair: YamlPair, source: string) {
  const keyRange = nodeRange(pair.key)
  if (keyRange === undefined) return undefined
  const valueRange = nodeRange(pair.value)
  if (valueRange !== undefined) {
    return { start: valueRange[0], end: valueRange[2] }
  }
  const colon = source.indexOf(':', keyRange[1])
  const lineEnd = source.indexOf('\n', keyRange[1])
  if (colon === -1 || (lineEnd !== -1 && colon > lineEnd)) return undefined
  return {
    start: colon + 1,
    end: lineEnd === -1 ? source.length : lineEnd,
  }
}

function lineStart(source: string, offset: number): number {
  return source.lastIndexOf('\n', offset - 1) + 1
}

function lineEnd(source: string, offset: number): number {
  if (offset > 0 && source[offset - 1] === '\n') return offset
  const nextLine = source.indexOf('\n', offset)
  return nextLine === -1 ? source.length : nextLine + 1
}

function fieldSourceRange(pair: YamlPair, source: string) {
  const keyStart = nodeRange(pair.key)?.[0]
  const range = pairRange(pair, source)
  if (keyStart === undefined || range === undefined) return undefined
  let start = lineStart(source, keyStart)
  const key = pair.key
  const hasCommentsBefore =
    typeof key === 'object' &&
    key !== null &&
    'commentBefore' in key &&
    typeof key.commentBefore === 'string'
  if (hasCommentsBefore) {
    let includedComment = false
    while (start > 0) {
      const previousLineEnd = start - 1
      const previousLineStart = lineStart(source, previousLineEnd)
      const previousLine = source.slice(previousLineStart, previousLineEnd)
      if (/^[ \t]*#/u.test(previousLine)) {
        includedComment = true
        start = previousLineStart
        continue
      }
      if (includedComment && previousLine.trim() === '') {
        start = previousLineStart
        continue
      }
      break
    }
  }
  return { start, end: lineEnd(source, range.end) }
}

function replaceField(
  githubSource: string,
  githubPair: YamlPair,
  bodyPair: YamlPair,
  bodySource: string,
): SourceEdit | undefined {
  const githubRange = fieldSourceRange(githubPair, githubSource)
  const bodyRange = fieldSourceRange(bodyPair, bodySource)
  if (githubRange === undefined || bodyRange === undefined) return undefined
  const githubField = githubSource.slice(githubRange.start, githubRange.end)
  const bodyField = bodySource.slice(bodyRange.start, bodyRange.end)
  const githubLineEnding = githubField.match(/\r?\n$/u)?.[0]
  const replacement =
    githubLineEnding === undefined || /\r?\n$/u.test(bodyField)
      ? bodyField
      : `${bodyField}${githubLineEnding}`
  return {
    start: githubRange.start,
    end: githubRange.end,
    replacement,
  }
}

function deleteField(source: string, pair: YamlPair): SourceEdit | undefined {
  const range = fieldSourceRange(pair, source)
  if (range === undefined) return undefined
  return { ...range, replacement: '' }
}

function fieldSource(pair: YamlPair, source: string) {
  const range = fieldSourceRange(pair, source)
  return range === undefined ? undefined : source.slice(range.start, range.end)
}

export function mergeFrontmatter(
  githubFrontmatter: string,
  bodyFrontmatter: string,
  baselineFrontmatter: string | undefined,
  titleIsTemplate: boolean,
  choices: Record<string, ArticlePublishImportChoice | undefined>,
): { frontmatter: string; title: string | undefined } | undefined {
  const githubParsed = parseEntries(githubFrontmatter)
  const bodyParsed = parseEntries(bodyFrontmatter)
  const baselineParsed =
    baselineFrontmatter === undefined
      ? undefined
      : parseEntries(baselineFrontmatter)

  if (
    githubParsed === undefined ||
    bodyParsed === undefined ||
    (baselineFrontmatter !== undefined && baselineParsed === undefined)
  ) {
    const decision = getImportDecision(
      githubFrontmatter,
      bodyFrontmatter,
      baselineFrontmatter,
      baselineFrontmatter !== undefined,
      choices['frontmatter:*'],
    )
    const frontmatter =
      decision.side === 'body' ? bodyFrontmatter : githubFrontmatter
    return {
      frontmatter: replaceTitleTemplate(frontmatter, titleIsTemplate),
      title: undefined,
    }
  }

  const github = githubParsed.entries
  const body = bodyParsed.entries
  const baseline = baselineParsed?.entries
  const keys = new Set([
    ...github.keys(),
    ...body.keys(),
    ...(baseline?.keys() ?? []),
  ])
  const titleKey = titleIsTemplate && keys.has('title') ? 'title' : undefined
  let frontmatter = githubFrontmatter
  const edits: SourceEdit[] = []
  const additions: string[] = []
  let importedTitle: string | undefined

  for (const key of keys) {
    if (key === 'date') continue
    const githubValue = github.get(key)
    const bodyValue = body.get(key)
    const baselineValue = baseline?.get(key)
    const choiceId = key === titleKey ? 'title' : `frontmatter:${key}`
    const decision = getImportDecision(
      githubValue,
      bodyValue,
      baselineValue,
      baseline !== undefined,
      choices[choiceId],
    )
    if (key === titleKey) {
      const selected = decision.side === 'body' ? bodyValue : githubValue
      const title = unwrap(selected)
      if (decision.side === 'github' && typeof title === 'string')
        importedTitle = title
      continue
    }
    if (decision.side !== 'body') continue

    const githubEntry = isFieldValue(githubValue) ? githubValue : undefined
    const bodyEntry = isFieldValue(bodyValue) ? bodyValue : undefined
    if (githubEntry !== undefined && bodyEntry !== undefined) {
      const edit = replaceField(
        githubFrontmatter,
        githubEntry.pair,
        bodyEntry.pair,
        bodyEntry.source,
      )
      if (edit === undefined) return undefined
      edits.push(edit)
    } else if (githubEntry !== undefined) {
      const edit = deleteField(githubFrontmatter, githubEntry.pair)
      if (edit === undefined) return undefined
      edits.push(edit)
    } else if (bodyEntry !== undefined) {
      const added = fieldSource(bodyEntry.pair, bodyEntry.source)
      if (added === undefined) return undefined
      additions.push(added)
    }
  }

  for (const edit of edits.sort((left, right) => right.start - left.start)) {
    frontmatter = `${frontmatter.slice(0, edit.start)}${edit.replacement}${frontmatter.slice(edit.end)}`
  }
  if (additions.length > 0) {
    const separator =
      frontmatter === '' || frontmatter.endsWith('\n') ? '' : '\n'
    frontmatter = `${frontmatter}${separator}${additions.join('')}`
  }

  return {
    frontmatter: replaceTitleTemplate(frontmatter, titleIsTemplate),
    title: importedTitle,
  }
}
