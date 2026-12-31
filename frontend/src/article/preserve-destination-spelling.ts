import { isMap, isScalar, parseDocument } from 'yaml'

import { exportArticleBody, type ExportFormat } from '#article/export'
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
}

function splitContent(content: string): ContentParts {
  const match = /^---[ \t]*\r?\n([\s\S]*?)(?:\r?\n)^---[ \t]*(?:\r?\n|$)/m.exec(
    content,
  )
  if (match === null || match.index !== 0) {
    return { frontmatter: undefined, body: content }
  }
  return {
    frontmatter: match[1],
    body: content.slice(match[0].length),
  }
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

function preserveBodySpelling(
  exportedBody: string,
  convertedRemoteBody: string,
  remoteBody: string,
): string | undefined {
  const exportedBlocks = getBlocks(exportedBody)
  const convertedRemoteBlocks = getBlocks(convertedRemoteBody)
  const remoteBlocks = getBlocks(remoteBody)
  if (
    exportedBlocks.length !== convertedRemoteBlocks.length ||
    remoteBlocks.length !== convertedRemoteBlocks.length
  ) {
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
  if (exportedBlocks.length === 0) return remoteBody
  return result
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
    replacements.push({
      from: range[0],
      to: range[1],
      value: remoteFrontmatter.slice(remoteRange[0], remoteRange[1]),
    })
  }

  replacements.sort((left, right) => right.from - left.from)
  return replacements.reduce(
    (result, replacement) =>
      `${result.slice(0, replacement.from)}${replacement.value}${result.slice(replacement.to)}`,
    exportedFrontmatter,
  )
}

export async function preserveDestinationSpelling(
  exportedContent: string,
  remoteContent: string,
  format: ExportFormat,
): Promise<string> {
  const exportedParts = splitContent(exportedContent)
  const remoteParts = splitContent(remoteContent)
  const remoteExport = await exportArticleBody(remoteParts.body, format, {
    restoreMdxComments: true,
  }).match(
    (value) => ({ value }) as const,
    () => undefined,
  )
  if (remoteExport === undefined) return exportedContent

  const preservedBody = preserveBodySpelling(
    exportedParts.body,
    remoteExport.value,
    remoteParts.body,
  )
  if (preservedBody === undefined) return exportedContent
  const roundTrip = await exportArticleBody(preservedBody, format, {
    restoreMdxComments: true,
  }).match(
    (value) => ({ value }) as const,
    () => undefined,
  )
  const normalizedExport = await exportArticleBody(exportedParts.body, format, {
    restoreMdxComments: true,
  }).match(
    (value) => ({ value }) as const,
    () => undefined,
  )
  if (roundTrip?.value !== normalizedExport?.value) return exportedContent

  if (
    exportedParts.frontmatter === undefined ||
    remoteParts.frontmatter === undefined
  ) {
    return `${exportedContent.slice(0, exportedContent.length - exportedParts.body.length)}${preservedBody}`
  }

  const preservedFrontmatter = preserveFrontmatterValues(
    exportedParts.frontmatter,
    remoteParts.frontmatter,
  )
  const exportedPrefixLength =
    exportedContent.length - exportedParts.body.length
  const exportedPrefix = exportedContent.slice(0, exportedPrefixLength)
  const frontmatterStart = exportedPrefix.indexOf('\n') + 1
  const frontmatterEnd = exportedPrefix.lastIndexOf('\n---')
  if (frontmatterStart <= 0 || frontmatterEnd < frontmatterStart) {
    return `${exportedPrefix}${preservedBody}`
  }
  return `${exportedPrefix.slice(0, frontmatterStart)}${preservedFrontmatter}${exportedPrefix.slice(frontmatterEnd)}${preservedBody}`
}
