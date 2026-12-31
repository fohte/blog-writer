import { okAsync, ResultAsync } from 'neverthrow'

import { DEFAULT_ARTICLE_TITLE } from '#article/constants'
import { formatLocalDate } from '#article/format-local-date'

export type ExportFormat = 'markdown' | 'mdx'

export function isValidArticleSlug(slug: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(slug)
}

export type ArticleExportTarget = {
  date?: string
  slug: string
  path: string
}

export type ArticleExportTargetState = {
  target: ArticleExportTarget | undefined
  slugIssue: 'unset' | 'invalid' | undefined
  dateIssue: 'missing' | undefined
}

function getFrontmatterDate(frontmatter: string): string | undefined {
  return /^date:\s*["']?(\d{4}-\d{2}-\d{2})(?=["'\sTt]|$)/m.exec(
    frontmatter,
  )?.[1]
}

export function getArticleExportTargetState(
  pathTemplate: string,
  slug: string,
  frontmatter: string,
): ArticleExportTargetState {
  const usesDate = pathTemplate.includes('{date}')
  const slugDate = usesDate ? /^(\d{4}-\d{2}-\d{2})-(.*)$/.exec(slug) : null
  const date = usesDate
    ? (slugDate?.[1] ?? getFrontmatterDate(frontmatter))
    : undefined
  const resolvedSlug = slugDate?.[2] ?? slug
  const slugIssue =
    resolvedSlug === ''
      ? 'unset'
      : isValidArticleSlug(resolvedSlug)
        ? undefined
        : 'invalid'
  const dateIssue = usesDate && date === undefined ? 'missing' : undefined
  if (slugIssue !== undefined || dateIssue !== undefined) {
    return { target: undefined, slugIssue, dateIssue }
  }

  return {
    target: {
      ...(date === undefined ? {} : { date }),
      slug: resolvedSlug,
      path: pathTemplate
        .replace('{date}', date ?? '')
        .replace('{slug}', resolvedSlug),
    },
    slugIssue: undefined,
    dateIssue: undefined,
  }
}

export function resolveArticleExportTarget(
  pathTemplate: string,
  slug: string,
  frontmatter: string,
): ArticleExportTarget | undefined {
  return getArticleExportTargetState(pathTemplate, slug, frontmatter).target
}

export function prependArticleFrontmatter(
  frontmatter: string,
  body: string,
): string {
  const normalizedFrontmatter = frontmatter
    .split('\n')
    .map(normalizeFrontmatterLine)
    .join('\n')
  return `---\n${normalizedFrontmatter}\n---\n\n${body}`
}

function normalizeFrontmatterLine(line: string): string {
  const match =
    /^([^#\s][^:]*:[ \t]*)("(?:\\.|[^"\\])*")([ \t]*(?:#.*)?)$/.exec(line)
  const prefix = match?.[1]
  const quotedValue = match?.[2]
  const suffix = match?.[3]
  if (prefix === undefined || quotedValue === undefined || suffix === undefined)
    return line

  const value = quotedValue.slice(1, -1)
  let hasEscapedDoubleQuote = false
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] !== '\\') continue
    if (value[index + 1] !== '"') return line
    hasEscapedDoubleQuote = true
    index += 1
  }
  if (!hasEscapedDoubleQuote && value.includes("'")) return line

  return `${prefix}'${value.replaceAll('\\"', '"').replaceAll("'", "''")}'${suffix}`
}

export function createArticleFrontmatter(
  template: string,
  title: string,
  publishedAt: number,
): string {
  return replaceFrontmatterTemplateValue(
    replaceFrontmatterTemplateValue(template, 'title', JSON.stringify(title)),
    'date',
    JSON.stringify(formatLocalDate(publishedAt)),
  )
}

export function createArticleFrontmatterForPublish(
  template: string,
  publishedAt: number,
): string {
  return replaceFrontmatterTemplateValue(
    template,
    'date',
    JSON.stringify(formatLocalDate(publishedAt)),
  )
}

export function preserveUnchangedArticleFrontmatterTemplates(
  storedFrontmatter: string,
  displayedFrontmatter: string,
  editedFrontmatter: string,
): string {
  const storedLines = storedFrontmatter.split('\n')
  const displayedLines = displayedFrontmatter.split('\n')
  const editedLines = editedFrontmatter.split('\n')

  for (const [lineNumber, storedLine] of storedLines.entries()) {
    if (!frontmatterTemplateValuePattern.test(storedLine)) continue
    const displayedLine = displayedLines[lineNumber]
    if (displayedLine === undefined) continue

    const matchingLines = editedLines.flatMap((line, index) =>
      line === displayedLine ? [index] : [],
    )
    if (matchingLines.length !== 1) continue
    const editedLineNumber = matchingLines[0]
    if (editedLineNumber === undefined) continue
    editedLines[editedLineNumber] = storedLine
  }

  return editedLines.join('\n')
}

const frontmatterTemplateValuePattern =
  /^([ \t]*(?:-[ \t]+)?(?:[^#\s][^:\n]*:[ \t]*)?)\{\{ (title|date) \}\}([ \t]*(?:#.*)?)$/

function replaceFrontmatterTemplateValue(
  template: string,
  name: 'title' | 'date',
  value: string,
): string {
  const pattern = new RegExp(frontmatterTemplateValuePattern.source, 'gm')
  return template.replace(
    pattern,
    (match, prefix: string, marker: string, suffix: string) =>
      marker === name ? `${prefix}${value}${suffix}` : match,
  )
}

const editorComponents = new Set([
  'CardLink',
  'ImageGrid',
  'Kbd',
  'SpeakerDeck',
])
const voidHtmlElements = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
])
const phrasingParents = new Set([
  'delete',
  'emphasis',
  'heading',
  'link',
  'linkReference',
  'paragraph',
  'strong',
  'tableCell',
])
const htmlRewritePattern = new RegExp(
  `<!--[\\s\\S]*?-->|<(${[...voidHtmlElements].join('|')})(?=[\\s/>])((?:"[^"]*"|'[^']*'|[^<>"'])*?)\\s*\\/?>`,
  'gi',
)

class ArticleExportError extends Error {
  constructor(cause: unknown) {
    super('MDX 形式に変換できませんでした。', { cause })
    this.name = 'ArticleExportError'
  }
}

type ExportNode = {
  type: string
  value?: string
  children?: unknown[]
}

function isExportNode(value: unknown): value is ExportNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    'type' in value &&
    typeof value.type === 'string'
  )
}

function getOpeningTag(
  value: string,
): { name: string; selfClosing: boolean } | undefined {
  const match = /^<([A-Za-z_$][\w$.-]*)(?:\s+[^<>]*)?\s*(\/?)>$/.exec(value)
  const name = match?.[1]
  if (name === undefined) return undefined
  return { name, selfClosing: match?.[2] === '/' }
}

function getClosingTagName(value: string): string | undefined {
  return /^<\/([A-Za-z_$][\w$.-]*)\s*>$/.exec(value)?.[1]
}

function rewriteHtml(node: ExportNode): void {
  if (node.type !== 'html' || node.value === undefined) return

  node.value = node.value.replace(
    htmlRewritePattern,
    (match, tagName: string | undefined, attributes: string | undefined) => {
      if (tagName === undefined) {
        const content = match.slice(4, -3).replaceAll('*/', '*\\/')
        return `{/*${content}*/}`
      }

      return `<${tagName}${(attributes ?? '').trimEnd()} />`
    },
  )
}

function rewritePhrasing(node: ExportNode): void {
  if (!phrasingParents.has(node.type) || node.children === undefined) return

  for (let index = 0; index < node.children.length; index += 1) {
    const current = node.children[index]
    if (
      !isExportNode(current) ||
      current.type !== 'html' ||
      current.value === undefined
    ) {
      continue
    }

    const openingTag = getOpeningTag(current.value)
    if (openingTag === undefined) {
      const closingTagName = getClosingTagName(current.value)
      if (
        closingTagName !== undefined &&
        !node.children.slice(0, index).some((candidate) => {
          if (!isExportNode(candidate) || candidate.type !== 'html')
            return false
          const candidateTag = getOpeningTag(candidate.value ?? '')
          return (
            candidateTag?.name === closingTagName && !candidateTag.selfClosing
          )
        })
      ) {
        current.type = 'text'
      }
      continue
    }

    if (
      voidHtmlElements.has(openingTag.name.toLowerCase()) ||
      editorComponents.has(openingTag.name) ||
      openingTag.selfClosing
    ) {
      continue
    }

    const hasClosingTag = node.children
      .slice(index + 1)
      .some(
        (candidate) =>
          isExportNode(candidate) &&
          candidate.type === 'html' &&
          getClosingTagName(candidate.value ?? '') === openingTag.name,
      )
    if (!hasClosingTag) current.type = 'text'
  }
}

function rewriteTree(node: ExportNode): void {
  rewriteHtml(node)
  rewritePhrasing(node)
  for (const child of node.children ?? []) {
    if (isExportNode(child)) rewriteTree(child)
  }
}

async function convertMdx(body: string): Promise<string> {
  const [{ remark }, { default: remarkMdx }, { default: remarkGfm }] =
    await Promise.all([
      import('remark'),
      import('remark-mdx'),
      import('remark-gfm'),
    ])
  const tree = remark().use(remarkGfm).parse(body)
  rewriteTree(tree)

  const processor = remark().use(remarkMdx).use(remarkGfm).data('settings', {
    bullet: '-',
    fences: true,
    resourceLink: true,
    rule: '-',
  })
  return processor.stringify(tree)
}

export function exportArticleBody(
  body: string,
  format: ExportFormat,
): ResultAsync<string, ArticleExportError> {
  if (format === 'markdown') return okAsync(body)

  return ResultAsync.fromPromise(
    convertMdx(body),
    (cause) => new ArticleExportError(cause),
  )
}

export function getArticleExportFilename(
  articleTitle: string,
  articleId: string,
  format: ExportFormat,
): string {
  const safeTitle = articleTitle
    .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, '_')
    .trim()
    .replace(/[. ]+$/g, '')
  const filenameBase =
    articleTitle.trim() === DEFAULT_ARTICLE_TITLE || safeTitle.length === 0
      ? articleId
      : safeTitle
  return `${filenameBase}.${format === 'markdown' ? 'md' : 'mdx'}`
}

export function downloadArticleFile(filename: string, contents: string): void {
  const url = URL.createObjectURL(
    new Blob([contents], { type: 'text/markdown;charset=utf-8' }),
  )
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.click()
  window.setTimeout(() => {
    URL.revokeObjectURL(url)
  }, 0)
}
