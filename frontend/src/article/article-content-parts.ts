import { markdownParser } from '#markdown/parser'

export type ArticleContentBlock = {
  from: number
  to: number
  contentFrom: number
  contentTo: number
}

export type ArticleContentParts = {
  frontmatter: string | undefined
  body: string
  frontmatterPrefix: string
  frontmatterSuffix: string
}

export function splitArticleContent(content: string): ArticleContentParts {
  const match =
    /^---[ \t]*\r?\n([\s\S]*?)(\r?\n)?(^---[ \t]*)(?:\r?\n|$)/m.exec(content)
  if (match === null || match.index !== 0) {
    return {
      frontmatter: undefined,
      body: content,
      frontmatterPrefix: '',
      frontmatterSuffix: '',
    }
  }
  const openingEnd = content.indexOf('\n') + 1
  const closingStart = match[0].lastIndexOf(match[3] ?? '')
  const frontmatterSuffixStart =
    match.index + closingStart - (match[2]?.length ?? 0)
  return {
    frontmatter: match[1] ?? '',
    body: content.slice(match[0].length),
    frontmatterPrefix: content.slice(0, openingEnd),
    frontmatterSuffix: match[0].slice(frontmatterSuffixStart),
  }
}

export function stripLeadingNewlines(body: string): string {
  return body.replace(/^(?:\r?\n)+/, '')
}

export function getArticleContentBlocks(source: string): ArticleContentBlock[] {
  const blocks: ArticleContentBlock[] = []
  let previousTo = 0
  let node = markdownParser.parse(source).topNode.firstChild
  while (node !== null) {
    blocks.push({
      from: previousTo,
      to: node.to,
      contentFrom: node.from,
      contentTo: node.to,
    })
    previousTo = node.to
    node = node.nextSibling
  }
  if (blocks.length > 0) {
    const last = blocks.at(-1)
    if (last !== undefined) last.to = source.length
  }
  return blocks
}
