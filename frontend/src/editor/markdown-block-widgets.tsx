import { syntaxTree } from '@codemirror/language'
import {
  EditorState,
  type Extension,
  Facet,
  Prec,
  StateEffect,
  StateField,
} from '@codemirror/state'
import { Decoration, EditorView, keymap, ViewPlugin } from '@codemirror/view'

import {
  createMarkdownTablePreview,
  type TableAlignment,
} from '#components/markdown-table-preview'
import { createMermaidPreviewElement } from '#components/mermaid-preview'
import { createBlockWidget } from '#editor/block-widget'
import {
  blockWidgetExclusionProviders,
  type BlockWidgetExclusionRange,
  collectBlockWidgetExclusions,
  equalBlockWidgetExclusionRanges,
  isBlockWidgetExcluded,
  refreshBlockWidgetExclusions,
} from '#editor/markdown-block-widget-exclusions'
import {
  type BlockSourceRange,
  type BlockWidgetSet,
  carryUnparsedBlockWidgets,
  mapBlockWidgetRanges,
  mapPreviousBlockWidgets,
  type SourcePreviewWidget,
} from '#editor/markdown-block-widget-preservation'
import {
  childNodes,
  hasMarkdownTablePreview,
  imageData,
  type MarkdownSyntaxNode,
  mermaidCodeText,
  selectionTouches,
} from '#editor/markdown-block-widget-utils'
import {
  markdownImageCaptionEffect,
  markdownImageCaptionStateField,
} from '#editor/markdown-image-caption-state'
import {
  createMarkdownImageCaptionWidget,
  rememberMarkdownImageCaptionBodyMouseDown,
  syncMarkdownImageCaptionInput,
} from '#editor/markdown-image-caption-widget'
import {
  buildMdxBlockWidgetDecorations,
  mdxImageGridImageExclusions,
} from '#editor/mdx-block-widgets'
import {
  cardLinkEditorEffect,
  cardLinkEditorStateField,
} from '#editor/mdx-card-link-editor-state'
import type { OgpFetcher } from '#lib/ogp-api'

declare global {
  interface HTMLElement {
    editContext?: EventTarget | null
  }
}

const compositionChanged = StateEffect.define<boolean>()
const refreshBlockWidgets = StateEffect.define()
export const blockWidgetOgpFetcher = Facet.define<
  OgpFetcher | undefined,
  OgpFetcher | undefined
>({
  combine: (fetchers) => fetchers[fetchers.length - 1],
})

type BlockWidgetState = BlockWidgetSet & {
  composing: boolean
  exclusions: BlockWidgetExclusionRange[]
}

function enterAdjacentBlock(direction: 'up' | 'down') {
  return (view: EditorView): boolean => {
    const state = view.state
    if (
      view.compositionStarted ||
      state.field(blockWidgetStateField).composing ||
      !state.selection.main.empty
    ) {
      return false
    }

    const { head } = state.selection.main
    const ranges = state.field(blockWidgetStateField).ranges
    const orderedRanges = direction === 'down' ? ranges : [...ranges].reverse()
    const adjacent = orderedRanges.find((range) => {
      if (direction === 'down' && range.from >= head) {
        return state.doc.sliceString(head, range.from).trim().length === 0
      }
      if (direction === 'up' && range.to <= head) {
        return state.doc.sliceString(range.to, head).trim().length === 0
      }
      return false
    })
    if (!adjacent) return false

    const position = direction === 'down' ? adjacent.from + 1 : adjacent.to - 1
    view.dispatch({
      selection: { anchor: position },
      scrollIntoView: true,
    })
    return true
  }
}

function markdownTable(state: EditorState, node: MarkdownSyntaxNode) {
  const children = childNodes(node)
  const headerNode = children.find((child) => child.name === 'TableHeader')
  const delimiterNode = children.find(
    (child) => child.name === 'TableDelimiter',
  )
  if (!headerNode || !delimiterNode) return null

  const cellsIn = (row: MarkdownSyntaxNode) =>
    childNodes(row)
      .filter((child) => child.name === 'TableCell')
      .map((cell) => state.doc.sliceString(cell.from, cell.to).trim())
  const header = cellsIn(headerNode)
  const delimiter = state.doc.sliceString(delimiterNode.from, delimiterNode.to)
  const delimiterCells = delimiter
    .trim()
    .replace(/^\|/u, '')
    .replace(/\|$/u, '')
    .split('|')
  const alignment: TableAlignment[] = header.map((_, index) => {
    const cell = delimiterCells[index]?.trim() ?? ''
    const left = cell.startsWith(':')
    const right = cell.endsWith(':')
    if (left && right) return 'center'
    if (right) return 'right'
    if (left) return 'left'
    return null
  })
  const rows = children
    .filter((child) => child.name === 'TableRow')
    .map(cellsIn)

  return { header, alignment, rows }
}

let nextMermaidWidgetId = 0

function buildBlockWidgetDecorations(
  state: EditorState,
  exclusions: readonly BlockWidgetExclusionRange[],
): BlockWidgetSet {
  const decorations = []
  const ranges: BlockSourceRange[] = []
  const sourceWidgets: SourcePreviewWidget[] = []
  const mdxWidgets = buildMdxBlockWidgetDecorations(
    state,
    exclusions,
    state.facet(blockWidgetOgpFetcher),
  )
  mdxWidgets.decorations.between(
    0,
    state.doc.length,
    (from, to, decoration) => {
      decorations.push(decoration.range(from, to))
    },
  )
  ranges.push(...mdxWidgets.ranges)
  const cursor = syntaxTree(state).cursor()
  const imageOccurrences = new Map<string, number>()

  while (cursor.next()) {
    if (cursor.name === 'Table') {
      if (!hasMarkdownTablePreview(cursor.node)) continue
      const table = markdownTable(state, cursor.node)
      const range = { from: cursor.from, to: cursor.to }
      if (
        table &&
        !selectionTouches(state, range.from, range.to) &&
        !isBlockWidgetExcluded(range, mdxWidgets.imageGridRanges) &&
        !isBlockWidgetExcluded(range, exclusions)
      ) {
        const source = state.doc.sliceString(range.from, range.to)
        const widget = createBlockWidget(
          () => createMarkdownTablePreview(table),
          'table:' + source,
          { sourceRange: range },
        )
        decorations.push(
          Decoration.replace({
            widget,
            block: true,
          }).range(range.from, range.to),
        )
        ranges.push(range)
      }
    }

    if (cursor.name === 'Image') {
      const image = imageData(state, cursor.node)
      const occurrence = image ? (imageOccurrences.get(image.src) ?? 0) : 0
      if (image) imageOccurrences.set(image.src, occurrence + 1)
      const insideImageGrid = image
        ? mdxWidgets.imageGridRanges.some(
            (grid) => image.from > grid.from && image.to < grid.to,
          )
        : false
      if (image && !insideImageGrid) {
        const range = { from: image.from, to: image.lineTo }
        const excluded = isBlockWidgetExcluded(range, exclusions)
        if (excluded) continue
        const active = state.field(markdownImageCaptionStateField)
        const activeForImage =
          active?.range.from === image.nodeFrom ? active : null
        const sourceVisible =
          activeForImage === null &&
          selectionTouches(state, range.from, range.to)
        const baseId = `image-caption:${image.src}:${String(occurrence)}`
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
          decorations.push(
            Decoration.widget({
              widget,
              block: true,
              side: 1,
            }).range(position),
          )
          sourceWidgets.push({ position, range, widget })
        } else {
          decorations.push(
            Decoration.replace({
              widget,
              block: true,
            }).range(image.from, image.lineTo),
          )
          ranges.push(range)
        }
      }
    }

    if (cursor.name === 'FencedCode') {
      const codeText = mermaidCodeText(state, cursor.node)
      if (codeText) {
        const source = state.doc
          .sliceString(codeText.from, codeText.to)
          .trimEnd()
        const range = { from: cursor.from, to: cursor.to }
        const excluded = isBlockWidgetExcluded(range, exclusions)
        if (
          excluded ||
          isBlockWidgetExcluded(range, mdxWidgets.imageGridRanges)
        )
          continue
        const sourceVisible = selectionTouches(state, range.from, range.to)
        const diagramId = 'markdown-mermaid-' + String(nextMermaidWidgetId++)
        const widget = createBlockWidget(
          (view) => {
            const refreshMeasurements = () => {
              view.requestMeasure()
            }
            return createMermaidPreviewElement(
              { id: diagramId, source },
              refreshMeasurements,
            )
          },
          'mermaid:' + source + (sourceVisible ? ':source' : ':rendered'),
          { sourceRange: range },
        )
        if (sourceVisible) {
          const position = cursor.to
          decorations.push(
            Decoration.widget({
              widget,
              block: true,
              side: 1,
            }).range(position),
          )
          sourceWidgets.push({ position, range, widget })
        } else {
          decorations.push(
            Decoration.replace({
              widget,
              block: true,
            }).range(cursor.from, cursor.to),
          )
          ranges.push(range)
        }
      }
    }
  }

  return {
    decorations: Decoration.set(decorations, true),
    ranges,
    sourceWidgets,
  }
}

const blockWidgetStateField = StateField.define<BlockWidgetState>({
  create(state) {
    const exclusions = collectBlockWidgetExclusions(state)
    const built = buildBlockWidgetDecorations(state, exclusions)
    return { composing: false, ...built, exclusions }
  },
  update(value, transaction) {
    const composition = transaction.effects.find((effect) =>
      effect.is(compositionChanged),
    )
    const refresh = transaction.effects.some(
      (effect) =>
        effect.is(refreshBlockWidgets) ||
        effect.is(refreshBlockWidgetExclusions),
    )
    const cardLinkEditorChanged = transaction.effects.some((effect) =>
      effect.is(cardLinkEditorEffect),
    )
    const imageCaptionChanged = transaction.effects.some((effect) =>
      effect.is(markdownImageCaptionEffect),
    )
    if (composition?.is(compositionChanged) === true) {
      if (composition.value) {
        const mapped = transaction.docChanged
          ? mapPreviousBlockWidgets(
              value,
              transaction.changes,
              transaction.startState.doc.length,
            )
          : value
        return {
          composing: true,
          decorations: mapped.decorations,
          exclusions: transaction.docChanged
            ? mapBlockWidgetRanges(value.exclusions, transaction.changes)
            : value.exclusions,
          ranges: mapped.ranges,
          sourceWidgets: mapped.sourceWidgets,
        }
      }
      return { ...value, composing: false }
    }
    if (value.composing) {
      const mapped = transaction.docChanged
        ? mapPreviousBlockWidgets(
            value,
            transaction.changes,
            transaction.startState.doc.length,
          )
        : value
      return {
        composing: true,
        decorations: mapped.decorations,
        exclusions: transaction.docChanged
          ? mapBlockWidgetRanges(value.exclusions, transaction.changes)
          : value.exclusions,
        ranges: mapped.ranges,
        sourceWidgets: mapped.sourceWidgets,
      }
    }
    const selectionChanged = !transaction.startState.selection.eq(
      transaction.state.selection,
    )
    const treeChanged =
      syntaxTree(transaction.startState) !== syntaxTree(transaction.state)
    const exclusions = collectBlockWidgetExclusions(transaction.state)
    const exclusionsChanged = !equalBlockWidgetExclusionRanges(
      value.exclusions,
      exclusions,
    )
    if (
      !transaction.docChanged &&
      !selectionChanged &&
      !refresh &&
      !cardLinkEditorChanged &&
      !imageCaptionChanged &&
      !treeChanged &&
      !exclusionsChanged
    ) {
      return value
    }
    const built = buildBlockWidgetDecorations(transaction.state, exclusions)
    return {
      composing: false,
      ...carryUnparsedBlockWidgets(
        value,
        built,
        transaction,
        exclusions,
        syntaxTree(transaction.state).length,
        transaction.state.field(markdownImageCaptionStateField)?.range,
      ),
      exclusions,
    }
  },
  provide: (field) =>
    EditorView.decorations.from(field, (value) => value.decorations),
})

const compositionEndPlugin = ViewPlugin.define(
  (view) => {
    let editContext: EventTarget | null = null
    let completionFrame: number | undefined
    const finishComposition = () => {
      if (completionFrame !== undefined) return
      completionFrame = requestAnimationFrame(() => {
        completionFrame = undefined
        if (!view.dom.isConnected || view.compositionStarted) return
        // iOS text committed from the candidate list is read in the next frame, before this callback.
        view.dispatch({ effects: compositionChanged.of(false) })
        view.dispatch({ effects: refreshBlockWidgets.of(null) })
      })
    }
    // With EditContext, compositionend fires on it instead of the DOM.
    // CodeMirror attaches it after creating view plugins.
    const updateEditContext = () => {
      const nextEditContext = view.contentDOM.editContext ?? null
      if (nextEditContext === editContext) return
      editContext?.removeEventListener('compositionend', finishComposition)
      editContext = nextEditContext
      editContext?.addEventListener('compositionend', finishComposition)
    }
    updateEditContext()
    return {
      finishComposition,
      update: updateEditContext,
      destroy() {
        editContext?.removeEventListener('compositionend', finishComposition)
        if (completionFrame !== undefined) {
          cancelAnimationFrame(completionFrame)
        }
      },
    }
  },
  {
    eventHandlers: {
      compositionend() {
        this.finishComposition()
        return false
      },
    },
  },
)

export const markdownBlockWidgets: Extension = [
  EditorView.baseTheme({
    '.cm-markdown-block-widget': {
      display: 'flow-root',
    },
  }),
  cardLinkEditorStateField,
  markdownImageCaptionStateField,
  EditorView.domEventHandlers({
    mousedown(event, view) {
      if (event.button === 0) rememberMarkdownImageCaptionBodyMouseDown(view)
      return false
    },
  }),
  EditorView.updateListener.of((update) => {
    if (update.docChanged)
      syncMarkdownImageCaptionInput(
        update.view,
        update.startState,
        update.changes,
        !update.transactions.some((transaction) =>
          transaction.isUserEvent('input.type'),
        ),
      )
  }),
  blockWidgetStateField,
  blockWidgetExclusionProviders.of(mdxImageGridImageExclusions),
  Prec.highest(
    keymap.of([
      { key: 'ArrowDown', run: enterAdjacentBlock('down') },
      { key: 'ArrowUp', run: enterAdjacentBlock('up') },
    ]),
  ),
  // A dispatch discards DOM changes CodeMirror has not read yet, so composition events must not dispatch synchronously.
  EditorState.transactionExtender.of((transaction) =>
    transaction.isUserEvent('input.type.compose') &&
    !transaction.startState.field(blockWidgetStateField).composing
      ? { effects: compositionChanged.of(true) }
      : null,
  ),
  compositionEndPlugin,
]
