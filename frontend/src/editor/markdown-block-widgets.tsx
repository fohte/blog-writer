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

import { createMarkdownImagePreview } from '#components/markdown-image-preview'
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
  imageData,
  type MarkdownSyntaxNode,
  selectionTouches,
} from '#editor/markdown-block-widget-utils'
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

  while (cursor.next()) {
    if (cursor.name === 'Table') {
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
          { sourceFrom: range.from, sourceRange: range, state },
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
      const insideImageGrid = image
        ? mdxWidgets.imageGridRanges.some(
            (grid) => image.from > grid.from && image.to < grid.to,
          )
        : false
      if (image && !insideImageGrid) {
        const range = { from: image.from, to: image.lineTo }
        const excluded = isBlockWidgetExcluded(range, exclusions)
        if (excluded) continue
        const sourceVisible = selectionTouches(state, range.from, range.to)
        const widget = createBlockWidget(
          () =>
            createMarkdownImagePreview({
              alt: image.alt,
              source: image.source,
              src: image.src,
            }),
          'image:' + image.source + (sourceVisible ? ':source' : ':rendered'),
          {
            attachDecorators: !sourceVisible,
            sourceFrom: image.nodeFrom,
            sourceFromOffset: image.nodeFrom - image.from,
            sourceRange: range,
            state,
          },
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
      const codeInfo = childNodes(cursor.node).find(
        (child) => child.name === 'CodeInfo',
      )
      const codeText = childNodes(cursor.node).find(
        (child) => child.name === 'CodeText',
      )
      if (
        codeInfo &&
        codeText &&
        state.doc.sliceString(codeInfo.from, codeInfo.to).trim() === 'mermaid'
      ) {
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
          {
            attachDecorators: !sourceVisible,
            sourceFrom: range.from,
            sourceRange: range,
            state,
          },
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
  cardLinkEditorStateField,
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

export function getBlockWidgetReplaceEnds(
  state: EditorState,
): ReadonlyMap<number, number> {
  const ranges = state.field(blockWidgetStateField, false)?.ranges ?? []
  return new Map(ranges.map(({ from, to }) => [from, to]))
}
