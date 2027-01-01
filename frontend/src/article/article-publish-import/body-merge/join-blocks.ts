import type { BodyBlock } from '#article/article-publish-import/body-merge'

type BlockSequence = {
  blocks: BodyBlock[]
  prefix: string
  suffix: string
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

function sequenceSeparator(
  previous: BodyBlock,
  current: BodyBlock,
  sequence: BlockSequence,
  previousIndex: number | undefined,
  currentIndex: number | undefined,
): string | undefined {
  if (previousIndex === undefined || currentIndex !== previousIndex + 1)
    return undefined
  const previousSequenceBlock = sequence.blocks[previousIndex]
  const currentSequenceBlock = sequence.blocks[currentIndex]
  if (previousSequenceBlock === undefined || currentSequenceBlock === undefined)
    return undefined
  const blocksMatch =
    previousSequenceBlock.value === previous.value &&
    currentSequenceBlock.value === current.value
  const hasBlankLine = /\n[ \t]*\r?\n/u.test(currentSequenceBlock.leading)
  return blocksMatch || hasBlankLine ? currentSequenceBlock.leading : undefined
}

function sideSeparator(
  previous: BodyBlock,
  current: BodyBlock,
  side: BodyBlock['source'],
  sequence: BlockSequence,
  mapping: Map<number, number>,
): string | undefined {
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
        previous?.baselineIndex !== undefined &&
        block.baselineIndex === previous.baselineIndex + 1
          ? baselineSequence.blocks[block.baselineIndex]?.leading
          : undefined
      const leading =
        previous === undefined
          ? block.index === 0
            ? block.leading
            : block.source === 'body'
              ? bodySequence.prefix
              : githubSequence.prefix
          : ((githubSeparator === baselineSeparator
              ? (bodySeparator ?? githubSeparator)
              : (githubSeparator ?? bodySeparator)) ?? '\n\n')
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
