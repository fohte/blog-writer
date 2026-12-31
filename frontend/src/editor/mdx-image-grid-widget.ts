import { syntaxTree } from '@codemirror/language'
import type { EditorView } from '@codemirror/view'

import {
  createMarkdownImagePreview,
  updateMarkdownImagePreview,
} from '#components/markdown-image-preview'
import { createMdxImageGridPreview } from '#components/mdx-image-grid-preview'
import { createBlockWidget } from '#editor/block-widget'
import type { MarkdownSyntaxNode } from '#editor/markdown-block-widget-utils'
import type { ActiveMarkdownImageCaption } from '#editor/markdown-image-caption-state'
import {
  createMarkdownImageCaptionFigure,
  updateMarkdownImageCaptionFigure,
} from '#editor/markdown-image-caption-widget'
import type { MarkdownImageCaptionOccurrence } from '#markdown/image-caption-identity'
import { imageGridImageData } from '#markdown/image-grid-pairs'
import { parseMdxComponentTag } from '#markdown/mdx-component-tag'

type BlockRange = Readonly<{ from: number; to: number }>

interface ImageGridWidgetSource {
  images: readonly MarkdownSyntaxNode[]
  range: BlockRange
}

function activeIdForImage(
  node: MarkdownSyntaxNode,
  occurrence: MarkdownImageCaptionOccurrence,
  activeCaption: ActiveMarkdownImageCaption | null,
) {
  if (
    activeCaption &&
    activeCaption.range.to > activeCaption.range.from &&
    activeCaption.range.from === node.from
  )
    return activeCaption.id
  return occurrence.id === activeCaption?.id
    ? `${occurrence.id}:node:${String(node.from)}`
    : occurrence.id
}

function gridCaptionIdentity(
  grid: ImageGridWidgetSource,
  occurrences: ReadonlyMap<number, MarkdownImageCaptionOccurrence>,
  activeCaption: ActiveMarkdownImageCaption | null,
) {
  return grid.images
    .map((node) => {
      const occurrence = occurrences.get(node.from)
      return occurrence
        ? activeIdForImage(node, occurrence, activeCaption)
        : node.name
    })
    .join('\u0000')
}

function finishGridCaption(
  view: EditorView,
  activeRangeTo: number,
  externalBlur: boolean,
): number {
  const { doc } = view.state
  let openingFrom = -1
  let closingFrom = -1
  const cursor = syntaxTree(view.state).cursor()
  while (cursor.next()) {
    if (
      cursor.name !== 'MdxComponentTag' ||
      cursor.from !== doc.lineAt(cursor.from).from
    )
      continue
    const tag = parseMdxComponentTag(doc.sliceString(cursor.from, cursor.to))
    if (tag?.name !== 'ImageGrid') continue
    if (!tag.closing && cursor.from <= activeRangeTo) openingFrom = cursor.from
    if (tag.closing && cursor.from >= activeRangeTo) {
      closingFrom = cursor.from
      break
    }
  }
  if (closingFrom === -1) return activeRangeTo
  const closingLine = doc.lineAt(closingFrom)
  if (closingLine.number < doc.lines)
    return doc.line(closingLine.number + 1).from
  if (externalBlur && openingFrom > 0) return doc.lineAt(openingFrom - 1).to
  return closingLine.to
}

function createGridImages(
  view: EditorView,
  grid: ImageGridWidgetSource,
  markdown: string,
  occurrences: ReadonlyMap<number, MarkdownImageCaptionOccurrence>,
  activeCaption: ActiveMarkdownImageCaption | null,
) {
  return grid.images.flatMap((node) => {
    const image = imageGridImageData(markdown, node)
    if (!image) return []
    if (node.name !== 'Image') {
      const figure = createMarkdownImagePreview({
        alt: image.alt,
        source: image.source,
        src: image.src,
      })
      return [figure]
    }
    const captionData = occurrences.get(node.from)
    const captionImage = captionData?.image
    if (!captionData || !captionImage) return []
    const figure = createMarkdownImageCaptionFigure(
      view,
      captionImage,
      activeIdForImage(node, captionData, activeCaption),
      captionData.occurrence,
      finishGridCaption,
    )
    return [figure]
  })
}

function updateGridImages(
  preview: HTMLElement,
  view: EditorView,
  grid: ImageGridWidgetSource,
  markdown: string,
  occurrences: ReadonlyMap<number, MarkdownImageCaptionOccurrence>,
  activeCaption: ActiveMarkdownImageCaption | null,
) {
  const children = [...preview.children].filter(
    (child): child is HTMLElement => child instanceof HTMLElement,
  )
  for (const [index, node] of grid.images.entries()) {
    const child = children[index]
    const image = imageGridImageData(markdown, node)
    if (!child || !image) continue
    if (node.name !== 'Image') {
      updateMarkdownImagePreview(child, {
        alt: image.alt,
        source: image.source,
        src: image.src,
      })
      continue
    }
    const captionData = occurrences.get(node.from)
    const captionImage = captionData?.image
    if (!captionData || !captionImage) continue
    updateMarkdownImageCaptionFigure(
      child,
      view,
      captionImage,
      activeIdForImage(node, captionData, activeCaption),
      captionData.occurrence,
      finishGridCaption,
    )
  }
}

export function createMdxImageGridBlockWidget(
  grid: ImageGridWidgetSource,
  markdown: string,
  gridSource: string,
  identity: string,
  activeCaption: ActiveMarkdownImageCaption | null,
  occurrences: ReadonlyMap<number, MarkdownImageCaptionOccurrence>,
) {
  return createBlockWidget(
    (view) =>
      createMdxImageGridPreview({
        images: createGridImages(
          view,
          grid,
          markdown,
          occurrences,
          activeCaption,
        ),
      }),
    identity,
    {
      contentKey: `${gridSource}:${gridCaptionIdentity(grid, occurrences, activeCaption)}:${activeCaption?.id ?? 'idle'}`,
      sourceRange: grid.range,
      stableIdentity: true,
      updatePreview: (preview, view) => {
        updateGridImages(
          preview,
          view,
          grid,
          markdown,
          occurrences,
          activeCaption,
        )
      },
    },
  )
}
