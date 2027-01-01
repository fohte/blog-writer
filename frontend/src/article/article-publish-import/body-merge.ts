import { getArticleContentBlocks } from '#article/article-content-parts'
import { restoreMdxCommentsInSource } from '#article/article-mdx-comments'
import {
  renderedValue,
  sameValue,
} from '#article/article-publish-import/frontmatter'
import type {
  ArticlePublishImportChange,
  ArticlePublishImportChoice,
} from '#article/article-publish-import/types'
import { markdownParser } from '#markdown/parser'

export type BodyBlock = {
  value: string
  content: string
  leading: string
  trailing: string
  index: number
  source: 'body' | 'github'
  baselineIndex?: number
}

type BlockSequence = {
  blocks: BodyBlock[]
  prefix: string
  suffix: string
}

type BodyHunk = {
  side: 'body' | 'github'
  start: number
  end: number
  replacement: BodyBlock[]
}

type BodyRegion = {
  start: number
  end: number
  hunks: BodyHunk[]
}

type Match = { baseline: number; side: number }

export function makeSequence(
  normalized: string,
  source: string,
  sourceName: BodyBlock['source'],
): BlockSequence | undefined {
  const normalizedBlocks = getArticleContentBlocks(normalized)
  const sourceBlocks = getArticleContentBlocks(source)
  if (normalizedBlocks.length !== sourceBlocks.length) return undefined

  const blocks = normalizedBlocks.flatMap((block, index) => {
    const sourceBlock = sourceBlocks[index]
    if (sourceBlock === undefined) return []
    return [
      {
        value: normalized.slice(block.contentFrom, block.contentTo),
        content: source.slice(sourceBlock.contentFrom, sourceBlock.contentTo),
        leading: source.slice(sourceBlock.from, sourceBlock.contentFrom),
        trailing: source.slice(sourceBlock.contentTo, sourceBlock.to),
        index,
        source: sourceName,
      },
    ]
  })
  const first = sourceBlocks[0]
  const prefix =
    first === undefined ? source : source.slice(0, first.contentFrom)
  const last = sourceBlocks.at(-1)
  const suffix = last === undefined ? '' : source.slice(last.contentTo, last.to)
  return { blocks, prefix, suffix }
}

export function makeWholeSequence(
  normalized: string,
  source: string,
  sourceName: BodyBlock['source'],
): BlockSequence {
  return {
    blocks: [
      {
        value: normalized,
        content: source,
        leading: '',
        trailing: '',
        index: 0,
        source: sourceName,
      },
    ],
    prefix: '',
    suffix: '',
  }
}

function lcsLengths(left: string[], right: string[]): Uint32Array {
  let previous = new Uint32Array(right.length + 1)
  for (const leftValue of left) {
    const current = new Uint32Array(right.length + 1)
    for (let index = 1; index <= right.length; index += 1) {
      current[index] =
        leftValue === right[index - 1]
          ? (previous[index - 1] ?? 0) + 1
          : Math.max(previous[index] ?? 0, current[index - 1] ?? 0)
    }
    previous = current
  }
  return previous
}

function findMatches(
  left: string[],
  right: string[],
  leftOffset = 0,
  rightOffset = 0,
): Match[] {
  if (left.length === 0 || right.length === 0) return []
  if (left.length === 1) {
    const side = right.indexOf(left[0] ?? '')
    return side < 0 ? [] : [{ baseline: leftOffset, side: rightOffset + side }]
  }
  const middle = Math.floor(left.length / 2)
  const rightReversed = [...right].reverse()
  const forward = lcsLengths(left.slice(0, middle), right)
  const backward = lcsLengths(left.slice(middle).reverse(), rightReversed)
  let split = 0
  let bestLength = -1
  for (let index = 0; index <= right.length; index += 1) {
    const length = (forward[index] ?? 0) + (backward[right.length - index] ?? 0)
    if (length > bestLength) {
      bestLength = length
      split = index
    }
  }
  return [
    ...findMatches(
      left.slice(0, middle),
      right.slice(0, split),
      leftOffset,
      rightOffset,
    ),
    ...findMatches(
      left.slice(middle),
      right.slice(split),
      leftOffset + middle,
      rightOffset + split,
    ),
  ]
}

function appendHunk(
  hunks: BodyHunk[],
  hunk: BodyHunk,
  hasStableNeighbor: boolean,
) {
  const replacedCount = hunk.end - hunk.start
  if (
    hunk.replacement.length !== replacedCount ||
    (replacedCount > 1 && !hasStableNeighbor)
  ) {
    hunks.push(hunk)
    return
  }

  for (let index = 0; index < replacedCount; index += 1) {
    const replacement = hunk.replacement[index]
    if (replacement === undefined) continue
    hunks.push({
      ...hunk,
      start: hunk.start + index,
      end: hunk.start + index + 1,
      replacement: [{ ...replacement, baselineIndex: hunk.start + index }],
    })
  }
}

export function diffSequence(
  baseline: BlockSequence,
  side: BlockSequence,
  sideName: BodyHunk['side'],
): { hunks: BodyHunk[]; mapping: Map<number, number> } {
  const matches = findMatches(
    baseline.blocks.map(({ value }) => value),
    side.blocks.map(({ value }) => value),
  )
  const hunks: BodyHunk[] = []
  let baselineFrom = 0
  let sideFrom = 0
  for (const match of matches) {
    if (match.baseline > baselineFrom || match.side > sideFrom) {
      const hasStableNeighbor = matches.some(
        (candidate) =>
          candidate.baseline < baselineFrom ||
          candidate.baseline >= match.baseline,
      )
      appendHunk(
        hunks,
        {
          side: sideName,
          start: baselineFrom,
          end: match.baseline,
          replacement: side.blocks.slice(sideFrom, match.side),
        },
        hasStableNeighbor,
      )
    }
    baselineFrom = match.baseline + 1
    sideFrom = match.side + 1
  }
  if (baselineFrom < baseline.blocks.length || sideFrom < side.blocks.length) {
    const hasStableNeighbor = matches.some(
      ({ baseline: matchedBaseline }) => matchedBaseline < baselineFrom,
    )
    appendHunk(
      hunks,
      {
        side: sideName,
        start: baselineFrom,
        end: baseline.blocks.length,
        replacement: side.blocks.slice(sideFrom),
      },
      hasStableNeighbor,
    )
  }
  return {
    hunks,
    mapping: new Map(matches.map(({ baseline, side }) => [baseline, side])),
  }
}

function hunksOverlap(left: BodyHunk, right: BodyHunk): boolean {
  const leftInsert = left.start === left.end
  const rightInsert = right.start === right.end
  if (leftInsert && rightInsert) return left.start === right.start
  if (leftInsert) return right.start < left.start && left.start < right.end
  if (rightInsert) return left.start < right.start && right.start < left.end
  return left.start < right.end && right.start < left.end
}

export function makeRegions(hunks: BodyHunk[]): BodyRegion[] {
  const regions: BodyRegion[] = []
  for (const hunk of hunks) {
    const related = regions.filter((region) =>
      region.hunks.some(
        (other) => other.side !== hunk.side && hunksOverlap(other, hunk),
      ),
    )
    const group = [
      hunk,
      ...related.flatMap(({ hunks: groupHunks }) => groupHunks),
    ]
    for (const region of related) regions.splice(regions.indexOf(region), 1)
    regions.push({
      start: Math.min(...group.map(({ start }) => start)),
      end: Math.max(...group.map(({ end }) => end)),
      hunks: group.sort((left, right) => left.start - right.start),
    })
  }
  return regions.sort(
    (left, right) => left.start - right.start || left.end - right.end,
  )
}

export function appendBodyBlocks(
  output: BodyBlock[],
  from: number,
  to: number,
  sequence: BlockSequence,
  mapping: Map<number, number>,
) {
  for (let index = from; index < to; index += 1) {
    const sideIndex = mapping.get(index)
    const block =
      sideIndex === undefined ? undefined : sequence.blocks[sideIndex]
    if (block !== undefined) output.push({ ...block, baselineIndex: index })
  }
}

function regionBlocks(
  region: BodyRegion,
  replacementHunks: BodyHunk[],
  unchangedSequence: BlockSequence,
  unchangedMapping: Map<number, number>,
): BodyBlock[] {
  const result: BodyBlock[] = []
  let cursor = region.start
  for (const hunk of replacementHunks) {
    appendBodyBlocks(
      result,
      cursor,
      hunk.start,
      unchangedSequence,
      unchangedMapping,
    )
    result.push(...hunk.replacement)
    cursor = hunk.end
  }
  appendBodyBlocks(
    result,
    cursor,
    region.end,
    unchangedSequence,
    unchangedMapping,
  )
  return result
}

export function sameBlocks(left: BodyBlock[], right: BodyBlock[]): boolean {
  return sameValue(
    left.map(({ value }) => value),
    right.map(({ value }) => value),
  )
}

export function displayValue(
  blocks: BodyBlock[],
  deleted: boolean,
): string | undefined {
  if (blocks.length === 0 && deleted) return undefined
  return blocks.map(({ value }) => value).join('\n\n')
}

export function makeBodyChange(
  id: string,
  githubValue: string | undefined,
  bodyValue: string | undefined,
  conflict: boolean,
): ArticlePublishImportChange {
  return {
    id,
    label: '本文',
    kind: 'body',
    githubValue:
      githubValue === undefined ? undefined : renderedValue(githubValue),
    bodyValue: bodyValue === undefined ? undefined : renderedValue(bodyValue),
    conflict,
  }
}

type MergedRegion = BodyRegion & {
  githubHunks: BodyHunk[]
  bodyHunks: BodyHunk[]
  githubBlocks: BodyBlock[]
  bodyBlocks: BodyBlock[]
  conflict: boolean
  changeId: string | undefined
}

export function analyzeRegion(
  region: BodyRegion,
  githubSequence: BlockSequence,
  bodySequence: BlockSequence,
  githubMapping: Map<number, number>,
  bodyMapping: Map<number, number>,
): MergedRegion {
  const githubHunks = region.hunks.filter(({ side }) => side === 'github')
  const bodyHunks = region.hunks.filter(({ side }) => side === 'body')
  const githubBlocks = regionBlocks(
    region,
    githubHunks,
    githubSequence,
    githubMapping,
  )
  const bodyBlocks = regionBlocks(region, bodyHunks, bodySequence, bodyMapping)
  return {
    ...region,
    githubHunks,
    bodyHunks,
    githubBlocks,
    bodyBlocks,
    conflict:
      githubHunks.length > 0 &&
      bodyHunks.length > 0 &&
      !sameBlocks(githubBlocks, bodyBlocks),
    changeId: undefined,
  }
}

export function selectSequence(
  raw: BlockSequence | undefined,
  normalized: string,
  source: string,
  sourceName: BodyBlock['source'],
  useWholeBody: boolean,
): BlockSequence {
  return useWholeBody || raw === undefined
    ? makeWholeSequence(normalized, source, sourceName)
    : raw
}

function sideIndex(
  block: BodyBlock,
  side: BodyBlock['source'],
  mapping: Map<number, number>,
): number | undefined {
  if (block.source === side) return block.index
  return block.baselineIndex === undefined
    ? undefined
    : mapping.get(block.baselineIndex)
}

type SequenceSeparator = {
  value: string
  blocksMatch: boolean
  keepsBlocksSeparate: boolean
}

function sequenceSeparator(
  previous: BodyBlock,
  current: BodyBlock,
  sequence: BlockSequence,
  previousIndex: number | undefined,
  currentIndex: number | undefined,
): SequenceSeparator | undefined {
  if (previousIndex === undefined || currentIndex !== previousIndex + 1)
    return undefined
  const previousSequenceBlock = sequence.blocks[previousIndex]
  const currentSequenceBlock = sequence.blocks[currentIndex]
  if (previousSequenceBlock === undefined || currentSequenceBlock === undefined)
    return undefined
  return {
    value: currentSequenceBlock.leading,
    blocksMatch:
      previousSequenceBlock.value === previous.value &&
      currentSequenceBlock.value === current.value,
    keepsBlocksSeparate:
      getArticleContentBlocks(
        `${previous.content}${currentSequenceBlock.leading}${current.content}`,
      ).length === 2,
  }
}

function sideSeparator(
  previous: BodyBlock,
  current: BodyBlock,
  side: BodyBlock['source'],
  sequence: BlockSequence,
  mapping: Map<number, number>,
): SequenceSeparator | undefined {
  return sequenceSeparator(
    previous,
    current,
    sequence,
    sideIndex(previous, side, mapping),
    sideIndex(current, side, mapping),
  )
}

export function joinBlocks(
  blocks: BodyBlock[],
  baselineSequence: BlockSequence,
  bodySequence: BlockSequence,
  githubSequence: BlockSequence,
  bodyMapping: Map<number, number>,
  githubMapping: Map<number, number>,
): string {
  const first = blocks[0]
  const last = blocks.at(-1)
  if (first === undefined || last === undefined) return ''
  const output = blocks
    .map((block, index) => {
      const previous = blocks[index - 1]
      const githubSeparator =
        previous === undefined
          ? undefined
          : sideSeparator(
              previous,
              block,
              'github',
              githubSequence,
              githubMapping,
            )
      const bodySeparator =
        previous === undefined
          ? undefined
          : sideSeparator(previous, block, 'body', bodySequence, bodyMapping)
      const baselineSeparator =
        previous === undefined
          ? undefined
          : sequenceSeparator(
              previous,
              block,
              baselineSequence,
              previous.baselineIndex,
              block.baselineIndex,
            )
      const githubChangedBoundary =
        baselineSeparator !== undefined &&
        githubSeparator !== undefined &&
        githubSeparator.value !== baselineSeparator.value &&
        githubSeparator.keepsBlocksSeparate
      const bodyChangedBoundary =
        baselineSeparator !== undefined &&
        bodySeparator !== undefined &&
        bodySeparator.value !== baselineSeparator.value &&
        bodySeparator.keepsBlocksSeparate
      const leading = githubChangedBoundary
        ? githubSeparator.value
        : bodyChangedBoundary
          ? bodySeparator.value
          : githubSeparator?.blocksMatch === true &&
              githubSeparator.keepsBlocksSeparate
            ? githubSeparator.value
            : bodySeparator?.blocksMatch === true &&
                bodySeparator.keepsBlocksSeparate
              ? bodySeparator.value
              : previous === undefined
                ? block.index === 0
                  ? block.leading
                  : block.source === 'body'
                    ? bodySequence.prefix
                    : githubSequence.prefix
                : '\n\n'
      return `${leading}${block.content}`
    })
    .join('')
  const lastSequence = last.source === 'github' ? githubSequence : bodySequence
  return (
    output +
    (last.index === lastSequence.blocks.length - 1
      ? last.trailing
      : githubSequence.suffix)
  )
}

export function selectedRegionBlocks(
  region: MergedRegion,
  choice: ArticlePublishImportChoice | undefined,
): BodyBlock[] {
  if (region.conflict)
    return choice === 'body' ? region.bodyBlocks : region.githubBlocks
  if (region.githubHunks.length > 0) return region.githubBlocks
  return region.bodyBlocks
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

export function normalizeOutput(body: string, format: 'markdown' | 'mdx') {
  return format === 'mdx' ? bodyWithMarkdownComments(body) : body
}
