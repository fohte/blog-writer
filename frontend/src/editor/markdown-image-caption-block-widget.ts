import type { EditorState, Range } from '@codemirror/state'
import { Decoration } from '@codemirror/view'

import type { BlockWidgetExclusionRange } from '#editor/markdown-block-widget-exclusions'
import { isBlockWidgetExcluded } from '#editor/markdown-block-widget-exclusions'
import type {
  BlockSourceRange,
  SourcePreviewWidget,
} from '#editor/markdown-block-widget-preservation'
import type { MarkdownSyntaxNode } from '#editor/markdown-block-widget-utils'
import {
  imageData,
  selectionTouches,
} from '#editor/markdown-block-widget-utils'
import {
  hasMarkdownImageCaptionTarget,
  markdownImageCaptionStateField,
} from '#editor/markdown-image-caption-state'
import { createMarkdownImageCaptionWidget } from '#editor/markdown-image-caption-widget'
import {
  markdownImageCaptionId,
  type MarkdownImageCaptionOccurrence,
} from '#markdown/image-caption-identity'

type CaptionWidgetDecoration = Readonly<{
  decoration: Range<Decoration>
  range: BlockSourceRange
  sourceWidget: SourcePreviewWidget | null
}>

export function createMarkdownImageCaptionBlockWidget(
  state: EditorState,
  node: MarkdownSyntaxNode,
  captionData: MarkdownImageCaptionOccurrence | undefined,
  imageGridRanges: readonly BlockSourceRange[],
  exclusions: readonly BlockWidgetExclusionRange[],
  imageOccurrences: Map<string, number>,
): CaptionWidgetDecoration | null {
  const image = imageData(state, node)
  if (!image) return null

  const occurrence =
    captionData?.occurrence ?? imageOccurrences.get(image.src) ?? 0
  if (!captionData) imageOccurrences.set(image.src, occurrence + 1)
  if (
    imageGridRanges.some((grid) => image.from > grid.from && image.to < grid.to)
  )
    return null

  const range = { from: image.from, to: image.lineTo }
  if (isBlockWidgetExcluded(range, exclusions)) return null

  const active = state.field(markdownImageCaptionStateField)
  const activeForImage =
    hasMarkdownImageCaptionTarget(active) &&
    active.range.from === image.nodeFrom
      ? active
      : null
  const sourceVisible =
    activeForImage === null && selectionTouches(state, range.from, range.to)
  const baseId =
    captionData?.id ?? markdownImageCaptionId(image.src, occurrence)
  const id =
    activeForImage?.id ??
    (baseId === active?.id
      ? `${baseId}:node:${String(image.nodeFrom)}`
      : baseId)
  const widget = createMarkdownImageCaptionWidget(
    image,
    id,
    occurrence,
    activeForImage !== null,
  )
  if (sourceVisible) {
    const position = image.lineTo
    return {
      decoration: Decoration.widget({
        widget,
        block: true,
        side: 1,
      }).range(position),
      range,
      sourceWidget: { position, range, widget },
    }
  }

  return {
    decoration: Decoration.replace({
      widget,
      block: true,
    }).range(image.from, image.lineTo),
    range,
    sourceWidget: null,
  }
}
