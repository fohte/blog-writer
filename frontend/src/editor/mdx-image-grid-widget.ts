import type { EditorState } from '@codemirror/state'

import { createMarkdownImagePreview } from '#components/markdown-image-preview'
import { createMdxImageGridPreview } from '#components/mdx-image-grid-preview'
import { createBlockWidget } from '#editor/block-widget'
import type { MarkdownSyntaxNode } from '#editor/markdown-block-widget-utils'
import { createMarkdownImageCaptionWidget } from '#editor/markdown-image-caption-widget'
import { markdownImageData } from '#markdown/image-data'
import { imageGridImageData } from '#markdown/image-grid-pairs'

type BlockRange = Readonly<{ from: number; to: number }>

interface ImageGridWidgetSource {
  images: readonly MarkdownSyntaxNode[]
  range: BlockRange
}

const captionWidgetsByPreview = new WeakMap<
  HTMLElement,
  ReturnType<typeof createMarkdownImageCaptionWidget>[]
>()

export function createMdxImageGridBlockWidget(
  state: EditorState,
  grid: ImageGridWidgetSource,
  markdown: string,
  gridSource: string,
  identity: string,
  editingCaptionId: string | null,
  imageOccurrences: ReadonlyMap<number, number>,
) {
  return createBlockWidget(
    (view) => {
      const childWidgets: ReturnType<
        typeof createMarkdownImageCaptionWidget
      >[] = []
      const preview = createMdxImageGridPreview({
        images: grid.images.flatMap((node) => {
          const image = imageGridImageData(markdown, node)
          if (!image) return []
          if (node.name !== 'Image')
            return [
              createMarkdownImagePreview({
                alt: image.alt,
                source: image.source,
                src: image.src,
              }),
            ]
          const captionImage = markdownImageData(state.doc, node)
          const occurrence = imageOccurrences.get(node.from)
          if (!captionImage || occurrence === undefined) return []
          const id = `image-caption:${captionImage.src}:${String(occurrence)}`
          const captionWidget = createMarkdownImageCaptionWidget(
            captionImage,
            id,
            occurrence,
            false,
            (currentView, activeRangeTo) => {
              const currentText = currentView.state.doc.toString()
              const closingFrom = currentText.indexOf(
                '</ImageGrid',
                activeRangeTo,
              )
              if (closingFrom === -1) return activeRangeTo
              const closingLine = currentView.state.doc.lineAt(closingFrom)
              return closingLine.to < currentView.state.doc.length
                ? closingLine.to + 1
                : closingLine.to
            },
          )
          const item = captionWidget.toDOM(view)
          item.classList.remove('cm-markdown-block-widget')
          item.style.display = 'contents'
          item.dataset['gridCaptionWidgetIndex'] = String(childWidgets.length)
          item.querySelector('figure')?.classList.remove('py-2')
          childWidgets.push(captionWidget)
          return [item]
        }),
      })
      captionWidgetsByPreview.set(preview, childWidgets)
      return preview
    },
    identity,
    {
      contentKey: `${gridSource}:${editingCaptionId ?? 'idle'}`,
      sourceRange: grid.range,
      stableIdentity: true,
      updatePreview: (preview, view) => {
        for (const item of preview.children) {
          if (!(item instanceof HTMLElement)) continue
          const index = Number(item.dataset['gridCaptionWidgetIndex'])
          const widget = captionWidgetsByPreview.get(preview)?.[index]
          if (widget) widget.updateDOM(item, view, widget)
        }
      },
    },
  )
}
