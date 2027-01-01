import { isAlias, isMap, isScalar, isSeq, parseDocument } from 'yaml'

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
import {
  finishFrontmatter,
  titleFromFrontmatter,
} from '#article/article-publish-import/frontmatter/title-template'
import type {
  ArticlePublishImportChange,
  ArticlePublishImportChoice,
} from '#article/article-publish-import/types'

export { replaceTitleTemplate } from '#article/article-publish-import/frontmatter/title-template'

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
  trailingDocumentCommentSuffix: string | undefined
}

type DocumentCommentValue = {
  readonly marker: typeof documentCommentMarker
  readonly value: string
}

export const trailingDocumentCommentField = {
  key: '\0document-comment-after',
  changeId: 'frontmatter:document-comment',
  bodyChangeId: 'body:frontmatter:document-comment',
  choiceId: 'frontmatter:document-comment',
  label: 'YAML',
} as const

const documentCommentMarker = Symbol('frontmatter-document-comment')
const fieldValueMarker = Symbol('frontmatter-field-value')

function isFieldValue(value: unknown): value is FieldValue {
  return (
    typeof value === 'object' &&
    value !== null &&
    'marker' in value &&
    value.marker === fieldValueMarker
  )
}

function isDocumentCommentValue(value: unknown): value is DocumentCommentValue {
  return (
    typeof value === 'object' &&
    value !== null &&
    'marker' in value &&
    value.marker === documentCommentMarker
  )
}

function unwrap(value: unknown): unknown {
  if (isFieldValue(value) || isDocumentCommentValue(value)) return value.value
  return value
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
    typeof document.comment === 'string' ? document.comment : undefined
  const lastPair = pairs.at(-1)
  const trailingDocumentCommentEdit =
    trailingDocumentComment === undefined || lastPair === undefined
      ? undefined
      : getTrailingDocumentCommentEdit(source, lastPair)
  const trailingDocumentCommentSuffix =
    trailingDocumentCommentEdit === undefined
      ? undefined
      : source.slice(
          trailingDocumentCommentEdit.start,
          trailingDocumentCommentEdit.end,
        )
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
    trailingDocumentCommentSuffix,
  } satisfies ParsedEntries
}

export function mapEntries(source: string): Map<string, unknown> | undefined {
  const parsed = parseEntries(source)
  if (parsed === undefined) return undefined
  const entries = new Map<string, unknown>(parsed.entries)
  if (parsed.trailingDocumentComment !== undefined) {
    entries.set(trailingDocumentCommentField.key, {
      marker: documentCommentMarker,
      value: parsed.trailingDocumentComment,
    } satisfies DocumentCommentValue)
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
  if (isDocumentCommentValue(value)) return renderDocumentComment(value.value)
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
      frontmatter: finishFrontmatter(
        frontmatter,
        titleIsTemplate,
        githubFrontmatter,
      ),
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
    choices[trailingDocumentCommentField.choiceId],
  )
  const trailingDocumentCommentSuffix =
    trailingDocumentCommentDecision.side === 'body'
      ? bodyParsed.trailingDocumentCommentSuffix
      : githubParsed.trailingDocumentCommentSuffix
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
  if (trailingDocumentCommentSuffix !== undefined) {
    const content = frontmatter.replace(/(?:\r?\n)+$/u, '')
    const commentSuffix = trailingDocumentCommentSuffix.replace(
      /(?:\r?\n)+$/u,
      '',
    )
    frontmatter =
      content === '' ? commentSuffix : `${content}\n${commentSuffix}`
  }

  return {
    frontmatter: finishFrontmatter(
      frontmatter,
      titleIsTemplate,
      githubFrontmatter,
    ),
    title: importedTitle,
  }
}
