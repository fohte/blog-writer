import { isMap, isScalar, parseDocument } from 'yaml'

import { exportArticleBody } from '#article/export'
import { markdownParser } from '#markdown/parser'

type Block = {
  from: number
  to: number
  contentFrom: number
  contentTo: number
}
type ContentParts = {
  frontmatter: string | undefined
  body: string
  frontmatterPrefix: string
  frontmatterSuffix: string
}

function splitContent(content: string): ContentParts {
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
    frontmatter: match[1],
    body: content.slice(match[0].length),
    frontmatterPrefix: content.slice(0, openingEnd),
    frontmatterSuffix: match[0].slice(frontmatterSuffixStart),
  }
}

function getLeadingNewlines(body: string): string {
  return /^(?:\r?\n)*/.exec(body)?.[0] ?? ''
}

function getBlocks(source: string): Block[] {
  const blocks: Block[] = []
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

function preserveMatchingBlockSpelling(
  exportedBody: string,
  convertedRemoteBody: string,
  remoteBody: string,
): string | undefined {
  const exportedBlocks = getBlocks(exportedBody)
  const convertedRemoteBlocks = getBlocks(convertedRemoteBody)
  const remoteBlocks = getBlocks(remoteBody)
  if (remoteBlocks.length !== convertedRemoteBlocks.length) {
    return undefined
  }

  const remoteBlocksByContent = new Map<string, number[]>()
  for (const [index, block] of convertedRemoteBlocks.entries()) {
    const originalBlock = remoteBlocks[index]
    if (originalBlock === undefined) return undefined
    const content = convertedRemoteBody.slice(
      block.contentFrom,
      block.contentTo,
    )
    const matches = remoteBlocksByContent.get(content) ?? []
    matches.push(index)
    remoteBlocksByContent.set(content, matches)
  }

  let result = ''
  let previousRemoteIndex: number | undefined
  for (const [index, block] of exportedBlocks.entries()) {
    const content = exportedBody.slice(block.contentFrom, block.contentTo)
    const matches = remoteBlocksByContent.get(content)
    const remoteIndex = matches?.shift()
    const remoteBlock =
      remoteIndex === undefined ? undefined : remoteBlocks[remoteIndex]
    if (remoteIndex === undefined || remoteBlock === undefined) {
      result += exportedBody.slice(block.from, block.to)
      previousRemoteIndex = undefined
      continue
    }
    const preserveLeadingSpace =
      index === 0 ? remoteIndex === 0 : previousRemoteIndex === remoteIndex - 1
    result += preserveLeadingSpace
      ? remoteBody.slice(remoteBlock.from, remoteBlock.contentFrom)
      : exportedBody.slice(block.from, block.contentFrom)
    result += remoteBody.slice(remoteBlock.contentFrom, remoteBlock.contentTo)
    if (index === exportedBlocks.length - 1) {
      result +=
        remoteIndex === remoteBlocks.length - 1
          ? remoteBody.slice(remoteBlock.contentTo, remoteBlock.to)
          : exportedBody.slice(block.contentTo, block.to)
    }
    previousRemoteIndex = remoteIndex
  }
  if (exportedBlocks.length === 0) return exportedBody
  return result
}

function hasSameBlockContent(left: string, right: string): boolean {
  const leftBlocks = getBlocks(left)
  const rightBlocks = getBlocks(right)
  return (
    leftBlocks.length === rightBlocks.length &&
    leftBlocks.every((leftBlock, index) => {
      const rightBlock = rightBlocks[index]
      return (
        rightBlock !== undefined &&
        left.slice(leftBlock.contentFrom, leftBlock.contentTo) ===
          right.slice(rightBlock.contentFrom, rightBlock.contentTo)
      )
    })
  )
}

function normalizeBodyForComparison(body: string): Promise<string | undefined> {
  return exportArticleBody(body, 'mdx', { restoreMdxComments: true }).match(
    (value) => value,
    (error) => {
      console.warn('Could not export a body for destination comparison', error)
      return undefined
    },
  )
}

export async function preserveMdxBodySpelling(
  exportedBody: string,
  remoteContent: string,
): Promise<string> {
  const remoteBody = splitContent(remoteContent).body
  const leadingNewlines = getLeadingNewlines(remoteBody)
  const bodyWithSeparator = `${leadingNewlines}${exportedBody}`
  const convertedRemoteBody = await normalizeBodyForComparison(remoteBody)
  if (convertedRemoteBody === undefined) return exportedBody

  const preservedBody = preserveMatchingBlockSpelling(
    bodyWithSeparator,
    convertedRemoteBody,
    remoteBody,
  )
  if (preservedBody === undefined) return exportedBody

  const [roundTrip, normalizedExport] = await Promise.all([
    normalizeBodyForComparison(preservedBody),
    normalizeBodyForComparison(bodyWithSeparator),
  ])
  if (
    roundTrip === undefined ||
    normalizedExport === undefined ||
    !hasSameBlockContent(roundTrip, normalizedExport)
  ) {
    return exportedBody
  }

  return preservedBody.startsWith(leadingNewlines)
    ? preservedBody.slice(leadingNewlines.length)
    : preservedBody
}

function scalarValue(value: unknown): string | number | boolean | undefined {
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value
  }
  return undefined
}

function preserveFrontmatterValues(
  exportedFrontmatter: string,
  remoteFrontmatter: string,
): string {
  const exported = parseDocument(exportedFrontmatter)
  const remote = parseDocument(remoteFrontmatter)
  if (
    exported.errors.length > 0 ||
    remote.errors.length > 0 ||
    !isMap(exported.contents) ||
    !isMap(remote.contents)
  ) {
    return exportedFrontmatter
  }

  const remoteEntries = new Map(
    remote.contents.items.flatMap((pair) =>
      isScalar(pair.key) && typeof pair.key.value === 'string'
        ? [[pair.key.value, pair.value] as const]
        : [],
    ),
  )
  const replacements: Array<{ from: number; to: number; value: string }> = []

  for (const pair of exported.contents.items) {
    if (!isScalar(pair.key) || typeof pair.key.value !== 'string') continue
    const remoteValue = remoteEntries.get(pair.key.value)
    if (!isScalar(pair.value) || !isScalar(remoteValue)) continue
    const exportedScalar = scalarValue(pair.value.value)
    const remoteScalar = scalarValue(remoteValue.value)
    const range = pair.value.range
    const remoteRange = remoteValue.range
    if (
      exportedScalar === undefined ||
      remoteScalar === undefined ||
      typeof exportedScalar !== typeof remoteScalar ||
      !Object.is(exportedScalar, remoteScalar)
    ) {
      continue
    }
    const exportedValue = exportedFrontmatter.slice(range[0], range[1])
    const remoteValueText = remoteFrontmatter.slice(
      remoteRange[0],
      remoteRange[1],
    )
    const followingText = exportedFrontmatter.slice(range[1])
    const trailingNewline = /(?:\r?\n)+$/.exec(exportedValue)?.[0] ?? ''
    const hasFollowingNewline = /^(?:\r?\n)/.test(followingText)
    const replacementValue =
      hasFollowingNewline && remoteValueText.endsWith('\n')
        ? remoteValueText.slice(0, remoteValueText.endsWith('\r\n') ? -2 : -1)
        : trailingNewline !== '' && !remoteValueText.endsWith('\n')
          ? `${remoteValueText}${trailingNewline}`
          : remoteValueText
    replacements.push({
      from: range[0],
      to: range[1],
      value: replacementValue,
    })
  }

  replacements.sort((left, right) => right.from - left.from)
  const preservedFrontmatter = replacements.reduce(
    (result, replacement) =>
      `${result.slice(0, replacement.from)}${replacement.value}${result.slice(replacement.to)}`,
    exportedFrontmatter,
  )
  return parseDocument(preservedFrontmatter).errors.length === 0
    ? preservedFrontmatter
    : exportedFrontmatter
}

export function preserveDestinationSpelling(
  exportedContent: string,
  remoteContent: string,
  preservedBody?: string,
): string {
  const exportedParts = splitContent(exportedContent)
  const remoteParts = splitContent(remoteContent)
  const remoteLeadingNewlines =
    remoteParts.frontmatter === undefined
      ? getLeadingNewlines(exportedParts.body)
      : getLeadingNewlines(remoteParts.body)
  const body =
    preservedBody === undefined
      ? exportedParts.body
      : `${remoteLeadingNewlines}${preservedBody}`
  const preservedFrontmatter =
    exportedParts.frontmatter === undefined ||
    remoteParts.frontmatter === undefined
      ? (exportedParts.frontmatter ?? '')
      : preserveFrontmatterValues(
          exportedParts.frontmatter,
          remoteParts.frontmatter,
        )
  return `${exportedParts.frontmatterPrefix}${preservedFrontmatter}${exportedParts.frontmatterSuffix}${body}`
}
