import { parseDocument } from 'yaml'

import { collectComments } from '#article/article-publish-import/frontmatter'
import type { ArticlePublishImportChange } from '#article/article-publish-import/types'
import type { ExportDestination } from '#lib/article-export-api'
import type { ArticleFileSyncChangedLine } from '#lib/article-file-sync-diff-lines'
import { getArticleFileSyncChangedLines } from '#lib/article-file-sync-diff-lines'

type FrontmatterField = Pick<
  ExportDestination['frontmatter_fields'][number],
  'key' | 'type'
>

type ListValue = { items: string[] | undefined; hasComments: boolean }

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((item: unknown) => typeof item === 'string')
  )
}

export function getArticlePublishImportFieldType(
  change: ArticlePublishImportChange,
  frontmatterFields: FrontmatterField[],
) {
  if (change.kind !== 'frontmatter') return undefined
  const key = change.id.startsWith('body:frontmatter:')
    ? change.id.slice('body:frontmatter:'.length)
    : change.id.slice('frontmatter:'.length)
  return frontmatterFields.find((field) => field.key === key)?.type
}

export function getArticlePublishImportListValue(
  value: string | undefined,
): ListValue {
  if (value === undefined) return { items: [], hasComments: false }
  const document = parseDocument(value)
  const parsed: unknown =
    document.errors.length === 0 ? document.toJSON() : undefined
  return {
    items: isStringArray(parsed) ? parsed : undefined,
    hasComments:
      typeof document.commentBefore === 'string' ||
      typeof document.comment === 'string' ||
      collectComments(document.contents).length > 0,
  }
}

export function getArticlePublishImportDiffLines(
  changes: ArticlePublishImportChange[],
  frontmatterFields: FrontmatterField[],
  bodyChanges = false,
): (ArticleFileSyncChangedLine & { presentation?: 'tag' | undefined })[] {
  return changes.flatMap((change) => {
    const fieldType = getArticlePublishImportFieldType(
      change,
      frontmatterFields,
    )
    const originalValue = bodyChanges ? change.githubValue : change.bodyValue
    const modifiedValue = bodyChanges ? change.bodyValue : change.githubValue
    const originalListValue =
      fieldType === 'list'
        ? getArticlePublishImportListValue(originalValue)
        : undefined
    const modifiedListValue =
      fieldType === 'list'
        ? getArticlePublishImportListValue(modifiedValue)
        : undefined
    const originalList = originalListValue?.items
    const modifiedList = modifiedListValue?.items
    const hasRenderedListComment =
      originalList !== undefined &&
      modifiedList !== undefined &&
      originalList.length === modifiedList.length &&
      originalList.every((item, index) => item === modifiedList[index]) &&
      originalValue !== modifiedValue
    const hasListComments =
      (originalListValue?.hasComments ?? false) ||
      (modifiedListValue?.hasComments ?? false)
    const preserveListSource = hasRenderedListComment || hasListComments
    const isTagDiff =
      originalList !== undefined &&
      modifiedList !== undefined &&
      !preserveListSource
    const original =
      originalList !== undefined && !preserveListSource
        ? originalList.join('\n')
        : (originalValue ?? '')
    const modified =
      modifiedList !== undefined && !preserveListSource
        ? modifiedList.join('\n')
        : (modifiedValue ?? '')
    return getArticleFileSyncChangedLines(original, modified)
      .filter(
        ({ kind, text }) =>
          text !== '' ||
          (kind === 'removed'
            ? originalValue !== undefined && originalValue !== ''
            : modifiedValue !== undefined && modifiedValue !== ''),
      )
      .map((line) => ({
        ...line,
        presentation: isTagDiff ? ('tag' as const) : undefined,
      }))
  })
}
