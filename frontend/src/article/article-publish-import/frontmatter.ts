import { isAlias, isMap, isScalar, isSeq, parseDocument, stringify } from 'yaml'

import type { SourceEdit } from '#article/article-publish-import/frontmatter/source-edit'
import {
  applyEdits,
  deleteField,
  fieldSource,
  nodeRange,
  replaceField,
  replaceFieldKeepingGithubValue,
  trailingDocumentCommentEdit as getTrailingDocumentCommentEdit,
} from '#article/article-publish-import/frontmatter/source-edit'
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
  readonly includesDocumentCommentBefore: boolean
}

type YamlPair = { key: unknown; value: unknown }
type ParsedEntries = {
  entries: Map<string, FieldValue>
  trailingDocumentComment: string | undefined
  trailingDocumentCommentEdit: SourceEdit | undefined
}

export const trailingDocumentCommentKey = '\0document-comment-after'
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

export function collectComments(
  node: unknown,
  comments: string[] = [],
): string[] {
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

function containsAnchorOrAlias(node: unknown): boolean {
  if (isAlias(node)) return true
  if (typeof node !== 'object' || node === null) return false
  if ('anchor' in node && typeof node.anchor === 'string') return true
  if ('key' in node && 'value' in node)
    return containsAnchorOrAlias(node.key) || containsAnchorOrAlias(node.value)
  if (isMap(node))
    return node.items.some(
      (pair) =>
        containsAnchorOrAlias(pair.key) || containsAnchorOrAlias(pair.value),
    )
  if (isSeq(node)) return node.items.some(containsAnchorOrAlias)
  return false
}

function renderDocumentComment(comment: string): string {
  return comment
    .split(/\r?\n/u)
    .map((line) => `#${line}`)
    .join('\n')
}

function parseEntries(source: string) {
  const document = parseDocument(source)
  if (document.errors.length > 0) return undefined
  if (document.contents != null && !isMap(document.contents)) return undefined
  if (
    isMap(document.contents) &&
    (document.contents.flow === true ||
      containsAnchorOrAlias(document.contents))
  )
    return undefined
  const entries = new Map<string, FieldValue>()
  const pairs = isMap(document.contents) ? document.contents.items : []
  const trailingDocumentComment =
    typeof document.comment === 'string'
      ? renderDocumentComment(document.comment)
      : undefined
  const lastPair = pairs.at(-1)
  const trailingDocumentCommentEdit =
    trailingDocumentComment === undefined || lastPair === undefined
      ? undefined
      : getTrailingDocumentCommentEdit(source, lastPair)
  for (const [index, pair] of pairs.entries()) {
    if (!isScalar(pair.key) || typeof pair.key.value !== 'string')
      return undefined
    const key = pair.key.value
    const documentCommentBefore =
      typeof document.commentBefore === 'string'
        ? document.commentBefore
        : undefined
    const includesDocumentCommentBefore =
      index === 0 && documentCommentBefore !== undefined
    const comments = collectComments(
      pair,
      includesDocumentCommentBefore ? [documentCommentBefore] : [],
    )
    const value: unknown = pair.value?.toJSON()
    entries.set(key, {
      marker: fieldValueMarker,
      value,
      comments,
      source,
      pair,
      includesDocumentCommentBefore,
    } satisfies FieldValue)
  }
  return {
    entries,
    trailingDocumentComment,
    trailingDocumentCommentEdit,
  } satisfies ParsedEntries
}

export function mapEntries(source: string): Map<string, unknown> | undefined {
  const parsed = parseEntries(source)
  if (parsed === undefined) return undefined
  const entries = new Map<string, unknown>(parsed.entries)
  if (parsed.trailingDocumentComment !== undefined) {
    entries.set(trailingDocumentCommentKey, parsed.trailingDocumentComment)
  }
  return entries
}

export function fieldValueData(value: unknown): unknown {
  return unwrap(value)
}

export function withFieldValueData(value: unknown, data: unknown): unknown {
  return isFieldValue(value) ? { ...value, value: data } : data
}

export function commentsOnlyValue(value: unknown): unknown {
  return isFieldValue(value) ? { ...value, value: undefined } : undefined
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

function renderedSourceValue(value: unknown): string | undefined {
  if (!isFieldValue(value) || !isScalar(value.pair.value))
    return renderedValue(value)
  const range = nodeRange(value.pair.value)
  if (range === undefined) return renderedValue(value)
  return renderedValue({
    ...value,
    value: value.source.slice(range[0], range[1]),
  })
}

export function renderedComparisonValues(
  left: unknown,
  right: unknown,
): [string | undefined, string | undefined] {
  const renderedLeft = renderedValue(left)
  const renderedRight = renderedValue(right)
  if (renderedLeft !== renderedRight || sameValue(left, right))
    return [renderedLeft, renderedRight]
  return [renderedSourceValue(left), renderedSourceValue(right)]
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
  const [renderedGithubValue, renderedBodyValue] = renderedComparisonValues(
    githubValue,
    bodyValue,
  )
  return {
    id,
    label,
    kind,
    githubValue: renderedGithubValue,
    bodyValue: renderedBodyValue,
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
    if (document.contents.flow === true) {
      const titleExists = document.contents.items.some(
        (item) => isScalar(item.key) && item.key.value === 'title',
      )
      if (titleExists) {
        const contents: unknown = document.toJSON()
        if (
          typeof contents === 'object' &&
          contents !== null &&
          !Array.isArray(contents)
        ) {
          const fields = Object.entries(contents).filter(
            ([key]) => key !== 'title',
          )
          const remainder =
            fields.length === 0
              ? ''
              : `\n${stringify(Object.fromEntries(fields)).trimEnd()}`
          return `title: {{ title }}${remainder}`
        }
      }
    }
    const pair = document.contents.items.find(
      (item) => isScalar(item.key) && item.key.value === 'title',
    )
    const keyRange = nodeRange(pair?.key)
    const valueRange = nodeRange(pair?.value)
    if (keyRange !== undefined) {
      const lineEndOffset = frontmatter.indexOf('\n', keyRange[1])
      const colon = frontmatter.indexOf(':', keyRange[1])
      if (colon !== -1 && (lineEndOffset === -1 || colon < lineEndOffset)) {
        const replaceStart = colon + 1
        if (valueRange !== undefined) {
          const rawValue = frontmatter.slice(replaceStart, valueRange[1])
          const suffix = frontmatter.slice(valueRange[1])
          const lineEnding = rawValue.match(/\r?\n$/u)?.[0]
          const replacement = ` {{ title }}${
            lineEnding !== undefined && !suffix.startsWith('\n')
              ? lineEnding
              : ''
          }`
          return `${frontmatter.slice(0, replaceStart)}${replacement}${suffix}`
        }

        const lineEnd =
          lineEndOffset === -1 ? frontmatter.length : lineEndOffset
        const lineTail = frontmatter.slice(replaceStart, lineEnd)
        const comment = /[ \t]*(#.*)$/u.exec(lineTail)?.[0] ?? ''
        return `${frontmatter.slice(0, replaceStart)} {{ title }}${comment}${frontmatter.slice(lineEnd)}`
      }
    }
  }
  return frontmatter.replace(
    /^(title:[ \t]*)([^\r\n]*?)([ \t]*(?:#.*)?)$/m,
    '$1{{ title }}$3',
  )
}

function finishFrontmatter(frontmatter: string, titleIsTemplate: boolean) {
  return replaceTitleTemplate(
    frontmatter.replace(/(?:\r?\n)+$/u, ''),
    titleIsTemplate,
  )
}

function titleFromFrontmatter(frontmatter: string): string | undefined {
  const document = parseDocument(frontmatter)
  if (document.errors.length > 0 || !isMap(document.contents)) return undefined
  const contents: unknown = document.toJSON()
  if (
    typeof contents !== 'object' ||
    contents === null ||
    Array.isArray(contents)
  )
    return undefined
  const value: unknown = Reflect.get(contents, 'title')
  return typeof value === 'string' ? value : undefined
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
      frontmatter: finishFrontmatter(frontmatter, titleIsTemplate),
      title:
        titleIsTemplate && decision.side === 'github'
          ? titleFromFrontmatter(frontmatter)
          : undefined,
    }
  }

  const github = githubParsed.entries
  const body = bodyParsed.entries
  const baseline = baselineParsed?.entries
  const trailingDocumentCommentDecision = getImportDecision(
    githubParsed.trailingDocumentComment,
    bodyParsed.trailingDocumentComment,
    baselineParsed?.trailingDocumentComment,
    baselineParsed !== undefined,
    choices['frontmatter:document-comment'],
  )
  const trailingDocumentComment =
    trailingDocumentCommentDecision.side === 'body'
      ? bodyParsed.trailingDocumentComment
      : githubParsed.trailingDocumentComment
  const keys = new Set([
    ...github.keys(),
    ...body.keys(),
    ...(baseline?.keys() ?? []),
  ])
  const titleKey = titleIsTemplate && keys.has('title') ? 'title' : undefined
  let frontmatter = githubFrontmatter
  const edits: SourceEdit[] = []
  if (githubParsed.trailingDocumentCommentEdit !== undefined) {
    edits.push(githubParsed.trailingDocumentCommentEdit)
  }
  const additions: string[] = []
  let importedTitle: string | undefined

  for (const key of keys) {
    const githubValue = github.get(key)
    const bodyValue = body.get(key)
    const baselineValue = baseline?.get(key)
    const choiceId = key === titleKey ? 'title' : `frontmatter:${key}`
    if (key === 'date') {
      const decision = getImportDecision(
        commentsOnlyValue(githubValue),
        commentsOnlyValue(bodyValue),
        commentsOnlyValue(baselineValue),
        baseline !== undefined,
        choices[choiceId],
      )
      if (decision.side === 'body') {
        const githubEntry = isFieldValue(githubValue) ? githubValue : undefined
        const bodyEntry = isFieldValue(bodyValue) ? bodyValue : undefined
        if (githubEntry !== undefined && bodyEntry !== undefined) {
          const edit = replaceFieldKeepingGithubValue(
            githubFrontmatter,
            githubEntry,
            bodyEntry,
          )
          if (edit === undefined) return undefined
          edits.push(edit)
        }
      }
      continue
    }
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
      if (decision.side === 'body') {
        const githubEntry = isFieldValue(githubValue) ? githubValue : undefined
        const bodyEntry = isFieldValue(bodyValue) ? bodyValue : undefined
        if (githubEntry !== undefined && bodyEntry !== undefined) {
          const edit = replaceField(githubFrontmatter, githubEntry, bodyEntry)
          if (edit === undefined) return undefined
          edits.push(edit)
        }
      }
      continue
    }
    if (decision.side !== 'body') continue

    const githubEntry = isFieldValue(githubValue) ? githubValue : undefined
    const bodyEntry = isFieldValue(bodyValue) ? bodyValue : undefined
    if (githubEntry !== undefined && bodyEntry !== undefined) {
      const edit = replaceField(githubFrontmatter, githubEntry, bodyEntry)
      if (edit === undefined) return undefined
      edits.push(edit)
    } else if (githubEntry !== undefined) {
      const edit = deleteField(githubFrontmatter, githubEntry)
      if (edit === undefined) return undefined
      edits.push(edit)
    } else if (bodyEntry !== undefined) {
      const added = fieldSource(bodyEntry)
      if (added === undefined) return undefined
      additions.push(added)
    }
  }

  frontmatter = applyEdits(frontmatter, edits)
  if (additions.length > 0) {
    const separator =
      frontmatter === '' || frontmatter.endsWith('\n') ? '' : '\n'
    frontmatter = `${frontmatter}${separator}${additions.join('')}`
  }
  if (trailingDocumentComment !== undefined) {
    const content = frontmatter.replace(/(?:\r?\n)+$/u, '')
    frontmatter =
      content === ''
        ? trailingDocumentComment
        : `${content}\n${trailingDocumentComment}`
  }

  return {
    frontmatter: finishFrontmatter(frontmatter, titleIsTemplate),
    title: importedTitle,
  }
}
