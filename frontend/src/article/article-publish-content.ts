import {
  type ArticleExportTargetState,
  type ExportFormat,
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
  remoteContent,
  slug,
}: {
  frontmatter: string
  path: string | null
  pathTemplate: string
  remoteContent: string | null
  slug: string
}): {
  pathDate: string | undefined
  targetFrontmatter: string
  targetState: ArticleExportTargetState
} {
  const pathDate =
    path === null ? undefined : articleDateFromPathTemplate(pathTemplate, path)
  const targetFrontmatter = frontmatterWithRemoteArticleDate(
    frontmatter,
    remoteContent,
    pathDate,
  )
  const targetState = getArticleExportTargetState(
    pathTemplate,
    slug,
    targetFrontmatter,
  )
  const target = targetState.target
  return {
    pathDate,
    targetFrontmatter,
    targetState:
      pathDate === undefined || target === undefined
        ? targetState
        : {
            ...targetState,
            target: {
              ...target,
              date: pathDate,
              path: pathTemplate
                .replace('{date}', pathDate)
                .replace('{slug}', target.slug),
            },
          },
  }
}

export async function compareArticlePublish({
  body,
  format,
  frontmatter,
  bodySpelling,
  pathTemplate,
  response,
  slug,
}: {
  body: string | undefined
  bodySpelling?: Promise<string> | undefined
  format: ExportFormat
  frontmatter: string
  pathTemplate: string
  response: Pick<ArticleFileResponse, 'content' | 'path'> | undefined
  slug: string
}) {
  const targetState = getArticlePublishTargetState({
    frontmatter,
    path: response?.path ?? null,
    pathTemplate,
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
      : await preserveDestinationSpelling(
          defaultContent,
          response.content,
          format,
          bodySpelling,
        ).then(
          (preservedContent) => preservedContent,
          (error: unknown) => {
            console.warn('Could not preserve destination spelling', error)
            return defaultContent
          },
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
  let pattern = '^'
  let index = 0
  let dateGroup: number | undefined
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
      pattern += '[^/]+'
    }
    index = placeholderIndex + match[0].length
  }

  pattern += `${escapeRegularExpression(pathTemplate.slice(index))}$`
  if (dateGroup === undefined) return undefined
  const value = new RegExp(pattern).exec(path)?.[dateGroup]
  return value !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? value
    : undefined
}

function frontmatterWithRemoteArticleDate(
  frontmatter: string,
  remoteContent: string | null,
  pathDate: string | undefined,
): string {
  if (remoteContent === null) return frontmatter
  const dateLine =
    articleDateLine(remoteContent) ??
    (pathDate === undefined ? undefined : `date: ${pathDate}`)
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
