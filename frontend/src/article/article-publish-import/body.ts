import {
  analyzeRegion,
  appendBodyBlocks,
  type BodyBlock,
  diffSequence,
  displayValue,
  joinBlocks,
  makeBodyChange,
  makeRegions,
  makeSequence,
  normalizeOutput,
  sameBlocks,
  selectedRegionBlocks,
  selectSequence,
} from '#article/article-publish-import/body-merge'
import type {
  ArticlePublishImportChange,
  ArticlePublishImportChoice,
} from '#article/article-publish-import/types'
import { exportArticleBody } from '#article/export'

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
  const rawBodySequence = makeSequence(normalizedBody, body, 'body')
  const rawGithubSequence = makeSequence(
    normalizedGithubBody,
    githubBody,
    'github',
  )
  const rawBaselineSequence =
    baselineBody === undefined || normalizedBaselineBody === undefined
      ? undefined
      : makeSequence(normalizedBaselineBody, baselineBody, 'github')
  const useWholeBody =
    rawBodySequence === undefined ||
    rawGithubSequence === undefined ||
    (baselineBody !== undefined && rawBaselineSequence === undefined)
  const bodySequence = selectSequence(
    rawBodySequence,
    normalizedBody,
    body,
    'body',
    useWholeBody,
  )
  const githubSequence = selectSequence(
    rawGithubSequence,
    normalizedGithubBody,
    githubBody,
    'github',
    useWholeBody,
  )
  const baselineSequence =
    baselineBody === undefined
      ? undefined
      : selectSequence(
          rawBaselineSequence,
          normalizedBaselineBody ?? '',
          baselineBody,
          'github',
          useWholeBody,
        )

  if (baselineSequence === undefined) {
    const { hunks } = diffSequence(githubSequence, bodySequence, 'body')
    const changes = hunks.map((hunk, index) =>
      makeBodyChange(
        `body:${String(index)}`,
        displayValue(
          githubSequence.blocks.slice(hunk.start, hunk.end),
          hunk.end > hunk.start,
        ),
        displayValue(hunk.replacement, hunk.end > hunk.start),
        false,
      ),
    )
    return {
      changes,
      bodyChanges: [],
      buildBody: () => normalizeOutput(githubBody, format),
    }
  }

  const githubDiff = diffSequence(baselineSequence, githubSequence, 'github')
  const bodyDiff = diffSequence(baselineSequence, bodySequence, 'body')
  const githubHunks = githubDiff.hunks
  const bodyHunks = bodyDiff.hunks
  const githubMapping = githubDiff.mapping
  const bodyMapping = bodyDiff.mapping
  const joinGithubMapping = new Map(githubMapping)
  const joinBodyMapping = new Map(bodyMapping)
  for (const hunk of githubHunks) {
    for (const block of hunk.replacement) {
      if (block.baselineIndex !== undefined)
        joinGithubMapping.set(block.baselineIndex, block.index)
    }
  }
  for (const hunk of bodyHunks) {
    for (const block of hunk.replacement) {
      if (block.baselineIndex !== undefined)
        joinBodyMapping.set(block.baselineIndex, block.index)
    }
  }
  const regions = makeRegions([...githubHunks, ...bodyHunks]).map((region) =>
    analyzeRegion(
      region,
      githubSequence,
      bodySequence,
      githubMapping,
      bodyMapping,
    ),
  )
  const changes: ArticlePublishImportChange[] = []
  const bodyChanges: ArticlePublishImportChange[] = []

  for (const region of regions) {
    if (region.bodyHunks.length > 0) {
      bodyChanges.push(
        makeBodyChange(
          `body:content:${String(bodyChanges.length)}`,
          displayValue(
            baselineSequence.blocks.slice(region.start, region.end),
            region.end > region.start,
          ),
          displayValue(region.bodyBlocks, region.end > region.start),
          region.conflict,
        ),
      )
    }

    if (
      region.githubHunks.length > 0 &&
      !sameBlocks(region.githubBlocks, region.bodyBlocks)
    ) {
      const id = `body:${String(changes.length)}`
      region.changeId = id
      changes.push(
        makeBodyChange(
          id,
          displayValue(region.githubBlocks, region.end > region.start),
          displayValue(region.bodyBlocks, region.end > region.start),
          region.conflict,
        ),
      )
    }
  }

  return {
    changes,
    bodyChanges,
    buildBody: (choices) => {
      const output: BodyBlock[] = []
      let cursor = 0
      for (const region of regions) {
        appendBodyBlocks(
          output,
          cursor,
          region.start,
          bodySequence,
          bodyMapping,
        )
        output.push(
          ...selectedRegionBlocks(region, choices[region.changeId ?? '']),
        )
        cursor = region.end
      }
      appendBodyBlocks(
        output,
        cursor,
        baselineSequence.blocks.length,
        bodySequence,
        bodyMapping,
      )
      return normalizeOutput(
        joinBlocks(
          output,
          baselineSequence,
          bodySequence,
          githubSequence,
          joinBodyMapping,
          joinGithubMapping,
        ),
        format,
      )
    },
  }
}
