import { syntaxTree } from '@codemirror/language'
import {
  type EditorState,
  type Extension,
  Facet,
  Prec,
  type Range,
  StateEffect,
  StateField,
  type Transaction,
} from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  keymap,
} from '@codemirror/view'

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
  childNodes,
  imageData,
  type MarkdownSyntaxNode,
  selectionTouches,
} from '#editor/markdown-block-widget-utils'
import {
  buildMdxBlockWidgetDecorations,
  mdxImageGridImageExclusions,
} from '#editor/mdx-block-widgets'
import { rangesOverlap } from '#editor/suggestion-layer-range'
import type { OgpFetcher } from '#lib/ogp-api'

const compositionChanged = StateEffect.define<boolean>()
const refreshBlockWidgets = StateEffect.define()
export const blockWidgetOgpFetcher = Facet.define<
  OgpFetcher | undefined,
  OgpFetcher | undefined
>({
  combine: (fetchers) => fetchers[fetchers.length - 1],
})

type BlockWidgetState = {
  composing: boolean
  decorations: DecorationSet
  exclusions: BlockWidgetExclusionRange[]
  ranges: BlockSourceRange[]
  sourceWidgets: SourcePreviewWidget[]
}

type BlockSourceRange = { from: number; to: number }
type SourcePreviewWidget = {
  position: number
  range: BlockSourceRange
  widget: ReturnType<typeof createBlockWidget>
}
type MappedReplacementWidget = {
  decoration: Decoration
  range: BlockSourceRange
}

function mapRanges(
  ranges: readonly BlockSourceRange[],
  changes: Parameters<DecorationSet['map']>[0],
): BlockSourceRange[] {
  return ranges.map(({ from, to }) => ({
    from: changes.mapPos(from, 1),
    to: changes.mapPos(to, -1),
  }))
}

function sameRange(first: BlockSourceRange, second: BlockSourceRange) {
  return first.from === second.from && first.to === second.to
}

function strictlyContains(outer: BlockSourceRange, inner: BlockSourceRange) {
  return (
    outer.from <= inner.from &&
    outer.to >= inner.to &&
    (outer.from < inner.from || outer.to > inner.to)
  )
}

function mapSourcePreviewWidgets(
  widgets: readonly SourcePreviewWidget[],
  changes: Parameters<DecorationSet['map']>[0],
): SourcePreviewWidget[] {
  return widgets
    .map(({ position, range, widget }) => ({
      position: changes.mapPos(position, 1),
      range: {
        from: changes.mapPos(range.from, 1),
        to: changes.mapPos(range.to, -1),
      },
      widget,
    }))
    .filter(({ range }) => range.from < range.to)
}

function mapPreviousBlockWidgets(
  previous: BlockWidgetState,
  changes: Parameters<DecorationSet['map']>[0],
  previousDocLength: number,
) {
  const oldDecorations: MappedReplacementWidget[] = []
  previous.decorations.between(0, previousDocLength, (from, to, decoration) => {
    if (previous.ranges.some((range) => sameRange(range, { from, to })))
      oldDecorations.push({ decoration, range: { from, to } })
  })
  const replacements = oldDecorations.flatMap(({ decoration, range }) => {
    const mappedRange = {
      from: changes.mapPos(range.from, 1),
      to: changes.mapPos(range.to, -1),
    }
    return mappedRange.from < mappedRange.to
      ? [{ decoration, range: mappedRange }]
      : []
  })
  const sourceWidgets = mapSourcePreviewWidgets(previous.sourceWidgets, changes)
  const decorations = [
    ...replacements.map(({ decoration, range }) =>
      decoration.range(range.from, range.to),
    ),
    ...sourceWidgets.map(({ position, widget }) =>
      Decoration.widget({ widget, block: true, side: 1 }).range(position),
    ),
  ]

  return {
    decorations: Decoration.set(decorations, true),
    ranges: replacements.map(({ range }) => range),
    replacements,
    sourceWidgets,
  }
}

function enterAdjacentBlock(direction: 'up' | 'down') {
  return (view: EditorView): boolean => {
    const state = view.state
    if (
      view.composing ||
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

type BuiltBlockWidgets = {
  decorations: DecorationSet
  ranges: BlockSourceRange[]
  sourceWidgets: SourcePreviewWidget[]
}

function buildBlockWidgetDecorations(
  state: EditorState,
  exclusions: readonly BlockWidgetExclusionRange[],
): BuiltBlockWidgets {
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

function carryUnparsedBlockWidgets(
  previous: BlockWidgetState,
  built: BuiltBlockWidgets,
  transaction: Transaction,
  exclusions: readonly BlockWidgetExclusionRange[],
): BuiltBlockWidgets {
  const { changes, state } = transaction
  const mappedPrevious = mapPreviousBlockWidgets(
    previous,
    changes,
    transaction.startState.doc.length,
  )
  const parsedTo = syntaxTree(state).length
  if (parsedTo >= state.doc.length) return built

  const candidates = mappedPrevious.replacements.filter(
    ({ range }) =>
      range.to > parsedTo &&
      !selectionTouches(state, range.from, range.to) &&
      !isBlockWidgetExcluded(range, exclusions),
  )
  const retained = candidates.filter(({ range }) =>
    built.ranges.every(
      (builtRange) =>
        !rangesOverlap(range, builtRange) ||
        strictlyContains(range, builtRange),
    ),
  )
  const superseded = built.ranges.filter((range) =>
    retained.some((candidate) => strictlyContains(candidate.range, range)),
  )

  const decorations: Range<Decoration>[] = []
  built.decorations.between(0, state.doc.length, (from, to, decoration) => {
    if (!superseded.some((range) => sameRange(range, { from, to })))
      decorations.push(decoration.range(from, to))
  })

  const retainedRanges: BlockSourceRange[] = []
  for (const { decoration, range } of retained) {
    decorations.push(decoration.range(range.from, range.to))
    retainedRanges.push(range)
  }

  const retainedSourceWidgets = mappedPrevious.sourceWidgets.filter(
    ({ range }) =>
      range.to > parsedTo &&
      selectionTouches(state, range.from, range.to) &&
      !isBlockWidgetExcluded(range, exclusions) &&
      retained.every((candidate) => !rangesOverlap(range, candidate.range)) &&
      built.ranges.every((builtRange) => !rangesOverlap(range, builtRange)) &&
      built.sourceWidgets.every(
        (builtWidget) => !rangesOverlap(range, builtWidget.range),
      ),
  )
  for (const { position, widget } of retainedSourceWidgets)
    decorations.push(
      Decoration.widget({ widget, block: true, side: 1 }).range(position),
    )

  return {
    decorations: Decoration.set(decorations, true),
    ranges: [
      ...built.ranges.filter(
        (range) => !superseded.some((candidate) => sameRange(candidate, range)),
      ),
      ...retainedRanges,
    ],
    sourceWidgets: [
      ...built.sourceWidgets.filter(
        ({ range }) =>
          !retained.some((candidate) => rangesOverlap(candidate.range, range)),
      ),
      ...retainedSourceWidgets,
    ],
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
            ? mapRanges(value.exclusions, transaction.changes)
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
          ? mapRanges(value.exclusions, transaction.changes)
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
      !treeChanged &&
      !exclusionsChanged
    ) {
      return value
    }
    const built = buildBlockWidgetDecorations(transaction.state, exclusions)
    return {
      composing: false,
      ...carryUnparsedBlockWidgets(value, built, transaction, exclusions),
      exclusions,
    }
  },
  provide: (field) =>
    EditorView.decorations.from(field, (value) => value.decorations),
})

export const markdownBlockWidgets: Extension = [
  blockWidgetStateField,
  blockWidgetExclusionProviders.of(mdxImageGridImageExclusions),
  Prec.highest(
    keymap.of([
      { key: 'ArrowDown', run: enterAdjacentBlock('down') },
      { key: 'ArrowUp', run: enterAdjacentBlock('up') },
    ]),
  ),
  EditorView.domEventHandlers({
    compositionstart: (_event, view) => {
      view.dispatch({ effects: compositionChanged.of(true) })
      return false
    },
    compositionend: (_event, view) => {
      view.dispatch({ effects: compositionChanged.of(false) })
      requestAnimationFrame(() => {
        if (view.dom.isConnected)
          view.dispatch({ effects: refreshBlockWidgets.of(null) })
      })
      return false
    },
  }),
]

export function getBlockWidgetReplaceEnds(
  state: EditorState,
): ReadonlyMap<number, number> {
  const ranges = state.field(blockWidgetStateField, false)?.ranges ?? []
  return new Map(ranges.map(({ from, to }) => [from, to]))
}
