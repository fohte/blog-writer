import {
  markdownImageData,
  type MarkdownImageSyntaxNode,
} from '#markdown/image-data'
import { decodeMdxAttributeValue } from '#markdown/mdx-component-tag'

type ImageGridImageNode = MarkdownImageSyntaxNode

type ImageGridImageData = Readonly<{
  alt: string
  source: string
  src: string
}>

type ImageGridTagSource = Readonly<{
  from: number
  to: number
  source: string
}>

type ImageGridPair<
  TTag extends ImageGridTagSource,
  TImage extends MarkdownImageSyntaxNode,
> = Readonly<{
  opening: TTag
  closing: TTag
  images: readonly TImage[]
  range: Readonly<{ from: number; to: number }>
}>

type AnalyzedImageGrid<
  TTag extends ImageGridTagSource,
  TImage extends MarkdownImageSyntaxNode,
> = ImageGridPair<TTag, TImage> & Readonly<{ renderable: boolean }>

function lineStartAt(markdown: string, position: number): number {
  return markdown.lastIndexOf('\n', position - 1) + 1
}

function isTopLevelTag(markdown: string, tag: ImageGridTagSource): boolean {
  return tag.from === lineStartAt(markdown, tag.from)
}

function withoutTrailingWhitespace(source: string): string {
  return source.replace(/[ \t]+$/u, '')
}

function safeImageSource(src: string): boolean {
  if (src.startsWith('/api/images/')) return true
  if (!URL.canParse(src)) return false
  const protocol = new URL(src).protocol
  return protocol === 'http:' || protocol === 'https:'
}

function htmlImageData(
  markdown: string,
  node: ImageGridImageNode,
): ImageGridImageData | null {
  if (node.name !== 'HTMLTag') return null
  const source = markdown.slice(node.from, node.to)
  if (source.includes('\n') || source.includes('\r')) return null
  if (!source.startsWith('<img') || !source.endsWith('/>')) return null

  const attributesEnd = source.length - 2
  const attributes = new Map<string, string>()
  const attributePattern =
    /\s+([A-Za-z_:][A-Za-z0-9:._-]*)\s*=\s*(?:"([^"\r\n]*)"|'([^'\r\n]*)')/gy
  let position = 4
  while (position < attributesEnd) {
    if (source.slice(position, attributesEnd).trim().length === 0) break
    attributePattern.lastIndex = position
    const match = attributePattern.exec(source)
    if (!match || match.index !== position) return null
    const name = match[1]?.toLowerCase()
    const value = match[2] ?? match[3]
    if (
      name === undefined ||
      name.length === 0 ||
      value === undefined ||
      attributes.has(name)
    )
      return null
    attributes.set(name, value)
    position = attributePattern.lastIndex
  }

  const rawSrc = attributes.get('src')
  if (rawSrc === undefined) return null
  const src = decodeMdxAttributeValue(rawSrc)
  if (!safeImageSource(src)) return null
  const lineFrom = lineStartAt(markdown, node.from)
  const lineTo = markdown.indexOf('\n', node.to)
  const sourceLine = markdown.slice(
    lineFrom,
    lineTo === -1 ? markdown.length : lineTo,
  )
  return {
    alt: decodeMdxAttributeValue(attributes.get('alt') ?? ''),
    source: sourceLine,
    src,
  }
}

export function imageGridImageData(
  markdown: string,
  node: ImageGridImageNode,
): ImageGridImageData | null {
  const image = markdownImageData(markdown, node)
  if (image !== null) return image
  return htmlImageData(markdown, node)
}

function hasImageOnlyContent(
  markdown: string,
  opening: ImageGridTagSource,
  closing: ImageGridTagSource,
  images: readonly ImageGridImageNode[],
): boolean {
  if (
    images.length === 0 ||
    images.some((image) => imageGridImageData(markdown, image) === null)
  )
    return false

  const openingLineBreak = markdown.indexOf('\n', opening.to)
  if (openingLineBreak === -1 || openingLineBreak >= closing.from) return false

  const closingLineStart = lineStartAt(markdown, closing.from)
  let nextImageIndex = 0
  let lineFrom = openingLineBreak + 1
  while (lineFrom < closingLineStart) {
    const nextLineBreak = markdown.indexOf('\n', lineFrom)
    const lineTo =
      nextLineBreak === -1 || nextLineBreak > closingLineStart
        ? closingLineStart
        : nextLineBreak
    const lineText = markdown.slice(lineFrom, lineTo)
    if (lineText.trim().length > 0) {
      const image = images[nextImageIndex]
      const nextImage = images[nextImageIndex + 1]
      if (
        !image ||
        image.from < lineFrom ||
        image.to > lineTo ||
        (nextImage !== undefined && nextImage.from < lineTo) ||
        lineText.trim() !== markdown.slice(image.from, image.to).trim()
      ) {
        return false
      }
      nextImageIndex += 1
    }
    if (lineTo === closingLineStart) break
    lineFrom = lineTo + 1
  }

  return nextImageIndex === images.length
}

export function pairImageGrids<
  TTag extends ImageGridTagSource,
  TImage extends ImageGridImageNode,
>(
  markdown: string,
  tags: readonly TTag[],
  images: readonly TImage[],
): ImageGridPair<TTag, TImage>[] {
  const openings: Array<{ tag: TTag; images: TImage[] }> = []
  const grids: ImageGridPair<TTag, TImage>[] = []
  let imageIndex = 0

  for (const tag of tags) {
    while (imageIndex < images.length) {
      const image = images[imageIndex]
      if (!image || image.from >= tag.from) break
      for (const opening of openings) {
        if (image.from > opening.tag.to) opening.images.push(image)
      }
      imageIndex += 1
    }
    if (!isTopLevelTag(markdown, tag)) continue
    const source = withoutTrailingWhitespace(tag.source)
    if (/^<ImageGrid[ \t]*>$/u.test(source)) {
      openings.push({ tag, images: [] })
      continue
    }
    if (!/^<\/ImageGrid[ \t]*>$/u.test(source)) continue

    const opening = openings.pop()
    if (!opening) continue
    grids.push({
      opening: opening.tag,
      closing: tag,
      images: opening.images.filter((image) => image.to < tag.from),
      range: { from: opening.tag.from, to: tag.to },
    })
  }

  return grids
}

export function analyzeImageGrids<
  TTag extends ImageGridTagSource,
  TImage extends ImageGridImageNode,
>(
  markdown: string,
  tags: readonly TTag[],
  images: readonly TImage[],
): AnalyzedImageGrid<TTag, TImage>[] {
  return pairImageGrids(markdown, tags, images).map((grid) => ({
    ...grid,
    renderable: hasImageOnlyContent(
      markdown,
      grid.opening,
      grid.closing,
      grid.images,
    ),
  }))
}
