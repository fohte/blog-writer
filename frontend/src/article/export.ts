import { okAsync, ResultAsync } from 'neverthrow'

import { DEFAULT_ARTICLE_TITLE } from '#article/constants'
import { formatLocalDate } from '#article/format-local-date'

export type ExportFormat = 'markdown' | 'mdx'

export function isValidArticleSlug(slug: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(slug)
}

type ArticleExportTarget = {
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

export function prependArticleFrontmatter(
  frontmatter: string,
  body: string,
  options: { verbatimLine?: string | undefined } = {},
): string {
  const normalizedFrontmatter = frontmatter
    .split('\n')
    .map((line) =>
      line === options.verbatimLine ? line : normalizeFrontmatterLine(line),
    )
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

export function hasArticleFrontmatterTemplateValue(
  template: string,
  name: 'title' | 'date',
): boolean {
  return articleFrontmatterTemplateValuePattern(name).test(template)
}

function replaceFrontmatterTemplateValue(
  template: string,
  name: 'title' | 'date',
  value: string,
): string {
  return template.replace(
    articleFrontmatterTemplateValuePattern(name),
    (_match, prefix: string) => `${prefix}${value}`,
  )
}

function articleFrontmatterTemplateValuePattern(
  name: 'title' | 'date',
): RegExp {
  return new RegExp(
    String.raw`^((?!-[ \t])[^#\s][^:\n]*:[ \t]*)\{\{ ${name} \}\}[ \t]*$`,
    'gm',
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
  position?:
    | {
        start?: { offset?: number | undefined } | undefined
        end?: { offset?: number | undefined } | undefined
      }
    | undefined
}

type ArticleBodyExportOptions = {
  restoreMdxComments?: boolean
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

type SourceRange = { from: number; to: number }

function getCodeRanges(
  node: ExportNode,
  ranges: SourceRange[] = [],
): SourceRange[] {
  if (node.type === 'code' || node.type === 'inlineCode') {
    const from = node.position?.start?.offset
    const to = node.position?.end?.offset
    if (from !== undefined && to !== undefined) ranges.push({ from, to })
  }
  for (const child of node.children ?? []) {
    if (isExportNode(child)) getCodeRanges(child, ranges)
  }
  return ranges
}

function restoreMdxComments(body: string, tree: ExportNode): string {
  const codeRanges = getCodeRanges(tree)
  let restored = ''
  let previousEnd = 0
  for (const match of body.matchAll(/\{\/\*([\s\S]*?)\*\/\}/g)) {
    const from = match.index
    const to = from + match[0].length
    const intersectsCode = codeRanges.some(
      (range) =>
        range.from < to &&
        from < range.to &&
        !(from <= range.from && range.to <= to),
    )
    restored += body.slice(previousEnd, from)
    restored += intersectsCode ? match[0] : `<!--${match[1] ?? ''}-->`
    previousEnd = to
  }
  return previousEnd === 0 ? body : `${restored}${body.slice(previousEnd)}`
}

async function convertMdx(
  body: string,
  options: ArticleBodyExportOptions = {},
): Promise<string> {
  const [{ remark }, { default: remarkMdx }, { default: remarkGfm }] =
    await Promise.all([
      import('remark'),
      import('remark-mdx'),
      import('remark-gfm'),
    ])
  const markdown = remark().use(remarkGfm)
  const parsed = markdown.parse(body)
  const source =
    options.restoreMdxComments === true
      ? restoreMdxComments(body, parsed)
      : body
  const tree = source === body ? parsed : markdown.parse(source)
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
  options: ArticleBodyExportOptions = {},
): ResultAsync<string, ArticleExportError> {
  if (format === 'markdown') return okAsync(body)

  return ResultAsync.fromPromise(
    convertMdx(body, options),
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
