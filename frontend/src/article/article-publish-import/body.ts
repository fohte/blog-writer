import {
  type ArticleContentBlock,
  getArticleContentBlocks,
} from '#article/article-content-parts'
import { restoreMdxCommentsInSource } from '#article/article-mdx-comments'
import {
  getImportDecision,
  renderedValue,
  sameValue,
} from '#article/article-publish-import/frontmatter'
import type {
  ArticlePublishImportChange,
  ArticlePublishImportChoice,
} from '#article/article-publish-import/types'
import { exportArticleBody } from '#article/export'
import { markdownParser } from '#markdown/parser'

type BodyUnit = {
  id: string
  githubValue: string
  bodyValue: string
  baselineValue: string | undefined
  hasBaseline: boolean
  bodyIndex: number
  useWholeBody: boolean
}

export type ArticlePublishImportBodyComparison = {
  changes: ArticlePublishImportChange[]
  bodyChanges: ArticlePublishImportChange[]
  buildBody: (
    choices: Record<string, ArticlePublishImportChoice | undefined>,
  ) => string
}

async function normalizeBody(body: string, format: 'markdown' | 'mdx') {
  if (format === 'markdown') return body
  return exportArticleBody(body, 'mdx', { restoreMdxComments: true }).match(
    (value) => value,
    () => body,
  )
}

function bodyUnitValue(
  source: string,
  blocks: ArticleContentBlock[],
  index: number,
  useWholeBody: boolean,
) {
  if (useWholeBody) return source
  const block = blocks[index]
  return block === undefined
    ? ''
    : source.slice(block.contentFrom, block.contentTo)
}

function bodyWithMarkdownComments(source: string): string {
  const sourceRanges: Array<{ from: number; to: number }> = []
  const visit = (node: ReturnType<typeof markdownParser.parse>['topNode']) => {
    if (node.type.name === 'FencedCode' || node.type.name === 'InlineCode') {
      sourceRanges.push({ from: node.from, to: node.to })
    }
    let child = node.firstChild
    while (child !== null) {
      visit(child)
      child = child.nextSibling
    }
  }
  visit(markdownParser.parse(source).topNode)
  return restoreMdxCommentsInSource(source, sourceRanges)
}

export async function compareArticlePublishBodies({
  baselineBody,
  body,
  format,
  githubBody,
}: {
  baselineBody: string | undefined
  body: string
  format: 'markdown' | 'mdx'
  githubBody: string
}): Promise<ArticlePublishImportBodyComparison> {
  const [normalizedBody, normalizedGithubBody, normalizedBaselineBody] =
    await Promise.all([
      normalizeBody(body, format),
      normalizeBody(githubBody, format),
      baselineBody === undefined
        ? undefined
        : normalizeBody(baselineBody, format),
    ])
  const bodyBlocks = getArticleContentBlocks(normalizedBody)
  const githubBlocks = getArticleContentBlocks(normalizedGithubBody)
  const baselineBlocks =
    normalizedBaselineBody === undefined
      ? undefined
      : getArticleContentBlocks(normalizedBaselineBody)
  const rawBodyBlocks = getArticleContentBlocks(body)
  const rawGithubBlocks = getArticleContentBlocks(githubBody)
  const rawBaselineBlocks =
    baselineBody === undefined
      ? undefined
      : getArticleContentBlocks(baselineBody)
  const blockCountsMatch =
    bodyBlocks.length === githubBlocks.length &&
    (baselineBlocks === undefined ||
      baselineBlocks.length === bodyBlocks.length) &&
    rawBodyBlocks.length === rawGithubBlocks.length &&
    (rawBaselineBlocks === undefined ||
      rawBaselineBlocks.length === rawBodyBlocks.length)
  const useWholeBody = !blockCountsMatch
  const bodyUnitCount = blockCountsMatch ? bodyBlocks.length : 1
  const units: BodyUnit[] = []
  const changes: ArticlePublishImportChange[] = []
  const bodyChanges: ArticlePublishImportChange[] = []

  for (let index = 0; index < bodyUnitCount; index += 1) {
    const githubValue = bodyUnitValue(
      normalizedGithubBody,
      githubBlocks,
      index,
      useWholeBody,
    )
    const bodyValue = bodyUnitValue(
      normalizedBody,
      bodyBlocks,
      index,
      useWholeBody,
    )
    const baselineValue =
      normalizedBaselineBody === undefined
        ? undefined
        : bodyUnitValue(
            normalizedBaselineBody,
            baselineBlocks ?? [],
            index,
            useWholeBody,
          )
    const unit: BodyUnit = {
      id: `body:${String(index)}`,
      githubValue,
      bodyValue,
      baselineValue,
      hasBaseline: normalizedBaselineBody !== undefined,
      bodyIndex: index,
      useWholeBody,
    }
    units.push(unit)
    const decision = getImportDecision(
      githubValue,
      bodyValue,
      baselineValue,
      unit.hasBaseline,
    )
    if (decision.bodyChanged) {
      bodyChanges.push({
        id: `body:content:${String(index)}`,
        label: '本文',
        kind: 'body',
        githubValue: renderedValue(baselineValue),
        bodyValue: renderedValue(bodyValue),
        conflict: decision.conflict,
      })
    }
    if (decision.githubChanged && !sameValue(githubValue, bodyValue)) {
      changes.push({
        id: unit.id,
        label: '本文',
        kind: 'body',
        githubValue: renderedValue(githubValue),
        bodyValue: renderedValue(bodyValue),
        conflict: decision.conflict,
      })
    }
  }

  return {
    changes,
    bodyChanges,
    buildBody: (choices) => {
      const outputBody = units
        .map((unit) => {
          const decision = getImportDecision(
            unit.githubValue,
            unit.bodyValue,
            unit.baselineValue,
            unit.hasBaseline,
            choices[unit.id],
          )
          if (unit.useWholeBody) {
            return decision.side === 'body' ? body : githubBody
          }
          const selectedBlocks =
            decision.side === 'body' ? rawBodyBlocks : rawGithubBlocks
          const block = selectedBlocks[unit.bodyIndex]
          const source = decision.side === 'body' ? body : githubBody
          return block === undefined ? '' : source.slice(block.from, block.to)
        })
        .join('')
      return format === 'mdx'
        ? bodyWithMarkdownComments(outputBody)
        : outputBody
    },
  }
}
