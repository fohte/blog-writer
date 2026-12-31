import {
  type ArticleExportTargetState,
  getArticleExportTargetState,
  prependArticleFrontmatter,
} from '#article/export'
import { formatLocalDate, formatLocalTime } from '#article/format-local-date'
import { preserveDestinationSpelling } from '#article/preserve-destination-spelling'
import type { ArticleFileResponse } from '#lib/article-export-api'

export function getArticlePublishTargetState({
  frontmatter,
  path,
  pathTemplate,
  published,
  remoteContent,
  slug,
}: {
  frontmatter: string
  path: string | null
  pathTemplate: string
  published?: { path: string; date: string | null } | null | undefined
  remoteContent: string | null
  slug: string
}): {
  pathDate: string | undefined
  targetFrontmatter: string
  targetState: ArticleExportTargetState
} {
  const pathDate =
    path === null ? undefined : articleDateFromPathTemplate(pathTemplate, path)
  const publishedTarget =
    published === null || published === undefined
      ? undefined
      : articleTargetFromPublishedPath(pathTemplate, published.path)
  const publishedDateLine =
    published === null || published === undefined || published.date === null
      ? undefined
      : (remoteDateLineForValue(remoteContent, published.date) ??
        `date: ${published.date}`)
  const targetFrontmatter = frontmatterWithRemoteArticleDate(
    frontmatter,
    remoteContent,
    publishedTarget?.pathDate ?? pathDate,
    publishedDateLine,
  )
  const targetState = getArticleExportTargetState(
    pathTemplate,
    publishedTarget?.slug ?? slug,
    targetFrontmatter,
  )
  const target = targetState.target
  const targetPathDate = publishedTarget?.pathDate ?? pathDate
  return {
    pathDate: targetPathDate,
    targetFrontmatter,
    targetState:
      targetPathDate === undefined || target === undefined
        ? targetState
        : {
            ...targetState,
            target: {
              ...target,
              date: targetPathDate,
              path:
                publishedTarget?.path ??
                pathTemplate
                  .replace('{date}', targetPathDate)
                  .replace('{slug}', target.slug),
            },
          },
  }
}

export function compareArticlePublish({
  body,
  frontmatter,
  preservedBody,
  pathTemplate,
  response,
  slug,
}: {
  body: string | undefined
  preservedBody?: string | undefined
  frontmatter: string
  pathTemplate: string
  response:
    | (Pick<ArticleFileResponse, 'content' | 'path'> &
        Partial<Pick<ArticleFileResponse, 'published'>>)
    | undefined
  slug: string
}) {
  const targetState = getArticlePublishTargetState({
    frontmatter,
    path: response?.path ?? null,
    pathTemplate,
    published: response?.published,
    remoteContent: response?.content ?? null,
    slug,
  })
  const target = targetState.targetState.target
  const remoteDateLine =
    response?.content === null || response === undefined
      ? undefined
      : articleDateLine(response.content)
  const defaultContent =
    body === undefined || target === undefined
      ? undefined
      : prependArticleFrontmatter(targetState.targetFrontmatter, body, {
          verbatimLine: remoteDateLine,
        })
  const content =
    defaultContent === undefined || response?.content == null
      ? defaultContent
      : preserveDestinationSpelling(
          defaultContent,
          response.content,
          preservedBody,
        )

  return {
    ...targetState,
    content,
    hasChanges:
      response === undefined || target === undefined || content === undefined
        ? undefined
        : articlePublishHasChanges(
            response.path,
            target.path,
            response.content ?? '',
            content,
          ),
  }
}

function articleDateFromPathTemplate(
  pathTemplate: string,
  path: string,
): string | undefined {
  return parseArticlePath(pathTemplate, path)?.pathDate
}

function parseArticlePath(
  pathTemplate: string,
  path: string,
): { pathDate: string | undefined; slug: string | undefined } | undefined {
  let pattern = '^'
  let index = 0
  let dateGroup: number | undefined
  let slugGroup: number | undefined
  let group = 0

  for (const match of pathTemplate.matchAll(/\{(date|slug)\}/g)) {
    const placeholderIndex = match.index
    const placeholder = match[1]
    pattern += escapeRegularExpression(
      pathTemplate.slice(index, placeholderIndex),
    )
    if (placeholder === 'date') {
      group += 1
      dateGroup = group
      pattern += '(\\d{4}-\\d{2}-\\d{2})'
    } else {
      group += 1
      slugGroup = group
      pattern += '([^/]+)'
    }
    index = placeholderIndex + match[0].length
  }

  pattern += `${escapeRegularExpression(pathTemplate.slice(index))}$`
  const match = new RegExp(pattern).exec(path)
  if (match === null) return undefined
  const pathDate = dateGroup === undefined ? undefined : match[dateGroup]
  const slug = slugGroup === undefined ? undefined : match[slugGroup]
  if (
    (dateGroup !== undefined && pathDate === undefined) ||
    (slugGroup !== undefined && slug === undefined)
  )
    return undefined
  return { pathDate, slug }
}

function frontmatterWithRemoteArticleDate(
  frontmatter: string,
  remoteContent: string | null,
  pathDate: string | undefined,
  preferredDateLine?: string,
): string {
  if (preferredDateLine !== undefined)
    return frontmatterWithLockedDateLine(frontmatter, preferredDateLine)
  if (remoteContent === null) return frontmatter
  const dateLine =
    articleDateLine(remoteContent) ??
    (pathDate === undefined ? undefined : `date: ${pathDate}`)
  if (dateLine === undefined) return frontmatter

  return frontmatterWithDateLine(frontmatter, dateLine)
}

export function frontmatterWithDateLine(
  frontmatter: string,
  dateLine: string | undefined,
): string {
  if (dateLine === undefined) return frontmatter
  const lines = frontmatter.split('\n')
  const dateIndex = lines.findIndex((line) => /^date:/.test(line))
  if (dateIndex >= 0) {
    lines[dateIndex] = dateLine
    return lines.join('\n')
  }
  if (frontmatter === '') return dateLine
  return `${frontmatter}${frontmatter.endsWith('\n') ? '' : '\n'}${dateLine}`
}

export function frontmatterWithLockedDateLine(
  frontmatter: string,
  dateLine: string | undefined,
): string {
  if (dateLine === undefined) return frontmatter
  const lines = frontmatter.split('\n')
  const dateIndex = lines.findIndex((line) => /^date:/.test(line))
  if (dateIndex < 0) return frontmatterWithDateLine(frontmatter, dateLine)
  return lines
    .map((line, index) => (index === dateIndex ? dateLine : line))
    .filter((line, index) => index === dateIndex || !/^date:/.test(line))
    .join('\n')
}

function articleTargetFromPublishedPath(
  pathTemplate: string,
  path: string,
): { pathDate: string | undefined; slug: string; path: string } | undefined {
  const parsed = parseArticlePath(pathTemplate, path)
  if (parsed === undefined) return undefined
  const slug = parsed.slug
  if (slug === undefined) return undefined

  return {
    pathDate: parsed.pathDate,
    slug,
    path,
  }
}

function remoteDateLineForValue(
  remoteContent: string | null,
  value: string,
): string | undefined {
  if (remoteContent === null) return undefined
  const line = articleDateLine(remoteContent)
  if (line === undefined) return undefined
  const remoteValue = /^date:\s*(.*?)\s*$/.exec(line)?.[1]
  if (remoteValue === undefined) return undefined
  const unquotedValue =
    (remoteValue.startsWith('"') && remoteValue.endsWith('"')) ||
    (remoteValue.startsWith("'") && remoteValue.endsWith("'"))
      ? remoteValue.slice(1, -1)
      : remoteValue
  return unquotedValue === value ? line : undefined
}

function articlePublishHasChanges(
  currentPath: string | null,
  targetPath: string,
  currentContent: string,
  nextContent: string,
): boolean {
  return currentPath !== targetPath || currentContent !== nextContent
}

export function formatArticleFileUpdatedAt(
  updatedAt: string | null,
  now = Date.now(),
): string | undefined {
  if (updatedAt === null) return undefined
  const timestamp = Date.parse(updatedAt)
  if (!Number.isFinite(timestamp)) return undefined
  const date = formatLocalDate(timestamp)
  return date === formatLocalDate(now)
    ? formatLocalTime(timestamp)
    : `${date} ${formatLocalTime(timestamp)}`
}

export function formatPublishedArticleDate(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value} に公開しました。`
  const match =
    /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}):\d{2}(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/.exec(
      value,
    )
  const date = match?.[1]
  const time = match?.[2]
  const zone = match?.[3]
  if (date === undefined || time === undefined || zone === undefined)
    return `${value} に公開しました。`
  return `${date} ${time} (${zone === 'Z' ? '+00:00' : zone}) に公開しました。`
}

function articleDateLine(content: string): string | undefined {
  const lines = content.split(/\r?\n/)
  if (lines[0]?.trim() !== '---') return undefined
  for (const line of lines.slice(1)) {
    if (line.trim() === '---') return undefined
    if (line.startsWith('date:')) return line
  }
  return undefined
}

function escapeRegularExpression(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
