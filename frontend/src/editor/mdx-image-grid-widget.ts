import type { EditorState } from '@codemirror/state'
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
import { markdownImageData } from '#markdown/image-data'
import { imageGridImageData } from '#markdown/image-grid-pairs'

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
  if (activeCaption?.range.from === node.from) return activeCaption.id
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

function finishGridCaption(view: EditorView, activeRangeTo: number): number {
  const closingFrom = view.state.doc
    .toString()
    .indexOf('</ImageGrid', activeRangeTo)
  if (closingFrom === -1) return activeRangeTo
  const closingLine = view.state.doc.lineAt(closingFrom)
  return closingLine.to < view.state.doc.length
    ? closingLine.to + 1
    : closingLine.to
}

function createGridImages(
  view: EditorView,
  state: EditorState,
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
      figure.dataset['gridImageKind'] = node.name
      return [figure]
    }
    const captionData = occurrences.get(node.from)
    const captionImage = markdownImageData(state.doc, node)
    if (!captionData || !captionImage) return []
    const figure = createMarkdownImageCaptionFigure(
      view,
      captionImage,
      activeIdForImage(node, captionData, activeCaption),
      captionData.occurrence,
      finishGridCaption,
    )
    figure.dataset['gridImageKind'] = node.name
    return [figure]
  })
}

function updateGridImages(
  preview: HTMLElement,
  view: EditorView,
  state: EditorState,
  grid: ImageGridWidgetSource,
  markdown: string,
  occurrences: ReadonlyMap<number, MarkdownImageCaptionOccurrence>,
  activeCaption: ActiveMarkdownImageCaption | null,
) {
  const children = [...preview.children].filter(
    (child): child is HTMLElement => child instanceof HTMLElement,
  )
  const structureChanged =
    children.length !== grid.images.length ||
    children.some(
      (child, index) =>
        child.dataset['gridImageKind'] !== grid.images[index]?.name,
    )
  if (structureChanged) {
    if (activeCaption) {
      const node = grid.images.find(
        (candidate) => candidate.from === activeCaption.range.from,
      )
      const child = children.find(
        (candidate) =>
          candidate.querySelector('figcaption')?.dataset['imageCaptionId'] ===
          activeCaption.id,
      )
      const captionData = node ? occurrences.get(node.from) : undefined
      const image = node ? markdownImageData(state.doc, node) : null
      if (node && child && captionData && image)
        updateMarkdownImageCaptionFigure(
          child,
          view,
          image,
          activeIdForImage(node, captionData, activeCaption),
          captionData.occurrence,
          finishGridCaption,
        )
    }
    preview.replaceChildren(
      ...createGridImages(
        view,
        state,
        grid,
        markdown,
        occurrences,
        activeCaption,
      ),
    )
    return
  }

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
    const captionImage = markdownImageData(state.doc, node)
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
  state: EditorState,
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
          state,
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
          state,
          grid,
          markdown,
          occurrences,
          activeCaption,
        )
      },
    },
  )
}
