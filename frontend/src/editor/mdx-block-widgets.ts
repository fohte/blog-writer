import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import { Decoration, type DecorationSet } from '@codemirror/view'

import { createMdxSpeakerDeckPreview } from '#components/mdx-speaker-deck-preview'
import { createBlockWidget } from '#editor/block-widget'
import {
  type BlockWidgetExclusionRange,
  isBlockWidgetExcluded,
} from '#editor/markdown-block-widget-exclusions'
import {
  type MarkdownSyntaxNode,
  selectionTouches,
} from '#editor/markdown-block-widget-utils'
import { markdownImageCaptionStateField } from '#editor/markdown-image-caption-state'
import { cardLinkEditorStateField } from '#editor/mdx-card-link-editor-state'
import {
  createMdxCardLinkEditorTrigger,
  createMdxCardLinkWidget,
} from '#editor/mdx-card-link-widget'
import { createMdxImageGridBlockWidget } from '#editor/mdx-image-grid-widget'
import type { OgpFetcher } from '#lib/ogp-api'
import {
  markdownImageCaptionId,
  type MarkdownImageCaptionOccurrence,
} from '#markdown/image-caption-identity'
import { markdownImageData } from '#markdown/image-data'
import {
  analyzeImageGrids,
  imageGridImageData,
  isImageGridImageCandidate,
  pairImageGrids,
} from '#markdown/image-grid-pairs'
import {
  type MdxComponentTag,
  parseMdxComponentTag,
} from '#markdown/mdx-component-tag'

type BlockRange = Readonly<{ from: number; to: number }>

type ImageGrid = Readonly<{
  closing: MarkdownSyntaxNode
  images: MarkdownSyntaxNode[]
  opening: MarkdownSyntaxNode
  range: BlockRange
  renderable: boolean
}>

type MdxSyntaxNodes = Readonly<{
  images: MarkdownSyntaxNode[]
  tags: MarkdownSyntaxNode[]
}>

interface MdxBlockWidgets {
  decorations: DecorationSet
  imageCaptionData: ReadonlyMap<number, MarkdownImageCaptionOccurrence> | null
  imageGridRanges: BlockRange[]
  ranges: BlockRange[]
}

function componentTag(state: EditorState, node: MarkdownSyntaxNode) {
  return parseMdxComponentTag(state.doc.sliceString(node.from, node.to))
}

function isTopLevelTag(state: EditorState, node: MarkdownSyntaxNode): boolean {
  return node.from === state.doc.lineAt(node.from).from
}

function hasOnlyAttribute(tag: MdxComponentTag, name: string): boolean {
  return tag.attributes.size === 1 && tag.attributes.has(name)
}

function safeCardUrl(value: string | undefined): string | null {
  if (value === undefined || value.length === 0 || !URL.canParse(value))
    return null
  const url = new URL(value)
  return url.protocol === 'http:' || url.protocol === 'https:' ? value : null
}

export type MdxBlockPreview =
  | Readonly<{ type: 'CardLink'; href: string }>
  | Readonly<{ type: 'SpeakerDeck'; id: string }>

export function mdxBlockPreview(
  state: EditorState,
  node: MarkdownSyntaxNode,
): MdxBlockPreview | null {
  const tag = componentTag(state, node)
  if (!tag || tag.closing || !tag.selfClosing || !isTopLevelTag(state, node))
    return null

  if (tag.name === 'CardLink') {
    const href = safeCardUrl(tag.attributes.get('href')?.value)
    return href === null ? null : { type: 'CardLink', href }
  }

  const id = tag.attributes.get('id')?.value
  if (
    tag.name === 'SpeakerDeck' &&
    hasOnlyAttribute(tag, 'id') &&
    id !== undefined &&
    /^[A-Za-z0-9]+$/u.test(id)
  ) {
    return { type: 'SpeakerDeck', id }
  }

  return null
}

export function mdxImageGridImageExclusions(
  state: EditorState,
): BlockWidgetExclusionRange[] {
  const ranges: BlockWidgetExclusionRange[] = []
  const { images, tags } = collectMdxSyntaxNodes(state)
  const markdown = state.doc.toString()
  for (const grid of pairImageGrids(
    markdown,
    imageGridTagSources(markdown, tags),
    images,
  )) {
    ranges.push(
      ...grid.images.map((image) => ({ from: image.from, to: image.to })),
    )
  }
  return ranges
}

function collectMdxSyntaxNodes(state: EditorState): MdxSyntaxNodes {
  const tags: MarkdownSyntaxNode[] = []
  const images: MarkdownSyntaxNode[] = []
  const cursor = syntaxTree(state).cursor()
  while (cursor.next()) {
    if (cursor.name === 'MdxComponentTag') tags.push(cursor.node)
    if (cursor.name === 'Image') images.push(cursor.node)
    if (
      cursor.name === 'HTMLTag' &&
      isImageGridImageCandidate(
        cursor.name,
        state.doc.sliceString(cursor.from, cursor.to),
        cursor.node.parent?.name,
      )
    )
      images.push(cursor.node)
  }
  return { images, tags }
}

function imageGridTagSources(
  markdown: string,
  tags: readonly MarkdownSyntaxNode[],
) {
  return tags.map((node) => ({
    from: node.from,
    to: node.to,
    source: markdown.slice(node.from, node.to),
    node,
  }))
}

function collectImageGrids(
  state: EditorState,
  tags: readonly MarkdownSyntaxNode[],
  images: readonly MarkdownSyntaxNode[],
): ImageGrid[] {
  const markdown = state.doc.toString()
  const tagSources = imageGridTagSources(markdown, tags)

  return analyzeImageGrids(markdown, tagSources, images).map(
    ({ opening, closing, images: gridImages, range, renderable }) => ({
      closing: closing.node,
      images: [...gridImages],
      opening: opening.node,
      range,
      renderable,
    }),
  )
}

export function buildMdxBlockWidgetDecorations(
  state: EditorState,
  exclusions: readonly BlockWidgetExclusionRange[],
  fetchOgp: OgpFetcher | undefined,
): MdxBlockWidgets {
  const { images, tags } = collectMdxSyntaxNodes(state)
  const markdown = state.doc.toString()
  const decorations = []
  const ranges: BlockRange[] = []
  const grids = collectImageGrids(state, tags, images)
  const imageGridRanges = grids.map((grid) => grid.range)
  const imageCaptionData =
    grids.length > 0 ? new Map<number, MarkdownImageCaptionOccurrence>() : null
  const occurrencesBySource = new Map<string, number>()
  const gridOccurrences = new Map<string, number>()
  if (imageCaptionData) {
    for (const node of images) {
      if (node.name !== 'Image') continue
      const image = markdownImageData(state.doc, node)
      if (!image) continue
      const occurrence = occurrencesBySource.get(image.src) ?? 0
      imageCaptionData.set(node.from, {
        image,
        id: markdownImageCaptionId(image.src, occurrence),
        occurrence,
      })
      occurrencesBySource.set(image.src, occurrence + 1)
    }
  }

  for (const grid of grids) {
    const { images: gridImages, range } = grid
    const gridSignature = gridImages
      .map((node) => {
        const image = imageGridImageData(markdown, node)
        return `${node.name}:${image?.src ?? ''}`
      })
      .join('\u0000')
    const gridOccurrence = gridOccurrences.get(gridSignature) ?? 0
    gridOccurrences.set(gridSignature, gridOccurrence + 1)
    const activeCaption = state.field(markdownImageCaptionStateField)
    const editingCaptionInGrid =
      activeCaption !== null &&
      activeCaption.range.to > activeCaption.range.from &&
      activeCaption.range.from > range.from &&
      activeCaption.range.from < range.to
    const imageExclusions = exclusions.filter(
      (excluded) =>
        !gridImages.some(
          (image) => excluded.from === image.from && excluded.to === image.to,
        ),
    )
    if (
      (selectionTouches(state, range.from, range.to) &&
        !editingCaptionInGrid) ||
      isBlockWidgetExcluded(range, imageExclusions) ||
      !grid.renderable
    )
      continue

    const source = state.doc.sliceString(range.from, range.to)
    const widget = createMdxImageGridBlockWidget(
      grid,
      markdown,
      source,
      `mdx:image-grid:${gridSignature}:${String(gridOccurrence)}`,
      activeCaption,
      imageCaptionData ?? new Map(),
    )
    decorations.push(
      Decoration.replace({ widget, block: true }).range(range.from, range.to),
    )
    ranges.push(range)
  }

  for (const node of tags) {
    const preview = mdxBlockPreview(state, node)
    if (!preview) continue

    const range = { from: node.from, to: node.to }
    if (
      isBlockWidgetExcluded(range, exclusions) ||
      imageGridRanges.some(
        (grid) => node.from >= grid.from && node.to <= grid.to,
      )
    )
      continue

    let widget: ReturnType<typeof createBlockWidget>
    const source = state.doc.sliceString(range.from, range.to)
    if (preview.type === 'CardLink') {
      const { href } = preview
      const activeEditor = state.field(cardLinkEditorStateField, false)
      if (
        activeEditor &&
        activeEditor.range.from === range.from &&
        activeEditor.range.to === range.to
      ) {
        widget = createMdxCardLinkWidget({
          activeEditor,
          fetchOgp,
          href,
          sourceRange: range,
          state,
        })
      } else if (selectionTouches(state, range.from, range.to)) {
        if (fetchOgp) {
          const trigger = createMdxCardLinkEditorTrigger(range)
          decorations.push(
            Decoration.widget({ block: true, side: 1, widget: trigger }).range(
              range.to,
            ),
          )
        }
        continue
      } else {
        widget = createMdxCardLinkWidget({
          fetchOgp,
          href,
          sourceRange: range,
          state,
        })
      }
    } else {
      if (selectionTouches(state, range.from, range.to)) continue
      const { id } = preview
      widget = createBlockWidget(
        () => createMdxSpeakerDeckPreview({ id }),
        `mdx:speaker-deck:${source}`,
        { sourceRange: range },
      )
    }

    decorations.push(
      Decoration.replace({ widget, block: true }).range(range.from, range.to),
    )
    ranges.push(range)
  }

  return {
    decorations: Decoration.set(decorations, true),
    imageCaptionData,
    imageGridRanges,
    ranges,
  }
}
