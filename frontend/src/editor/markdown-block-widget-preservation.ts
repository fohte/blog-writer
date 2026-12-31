import { type Range, type Transaction } from '@codemirror/state'
import { Decoration, type DecorationSet } from '@codemirror/view'

import type { createBlockWidget } from '#editor/block-widget'
import {
  type BlockWidgetExclusionRange,
  isBlockWidgetExcluded,
} from '#editor/markdown-block-widget-exclusions'
import { selectionTouches } from '#editor/markdown-block-widget-utils'
import { rangesOverlap } from '#editor/text-range-utils'

export type BlockSourceRange = { from: number; to: number }

export type SourcePreviewWidget = {
  position: number
  range: BlockSourceRange
  widget: ReturnType<typeof createBlockWidget>
}

export type BlockWidgetSet = {
  decorations: DecorationSet
  ranges: BlockSourceRange[]
  sourceWidgets: SourcePreviewWidget[]
}

type MappedReplacementWidget = {
  decoration: Decoration
  range: BlockSourceRange
}

export function mapBlockWidgetRanges(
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

export function mapPreviousBlockWidgets(
  previous: BlockWidgetSet,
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

export function carryUnparsedBlockWidgets(
  previous: BlockWidgetSet,
  built: BlockWidgetSet,
  transaction: Transaction,
  exclusions: readonly BlockWidgetExclusionRange[],
  parsedTo: number,
  preservedRange?: BlockSourceRange,
): BlockWidgetSet {
  const { changes, state } = transaction
  if (parsedTo >= state.doc.length) return built

  const mappedPrevious = mapPreviousBlockWidgets(
    previous,
    changes,
    transaction.startState.doc.length,
  )
  const isUnparsedPreservedRange = (range: BlockSourceRange) =>
    preservedRange !== undefined &&
    range.to > parsedTo &&
    range.from <= preservedRange.from &&
    preservedRange.from <= range.to

  const candidates = mappedPrevious.replacements.filter(
    ({ range }) =>
      (isUnparsedPreservedRange(range) ||
        (range.to > parsedTo &&
          !selectionTouches(state, range.from, range.to))) &&
      !isBlockWidgetExcluded(range, exclusions),
  )
  const retained = candidates.filter(({ range }) =>
    built.ranges.every(
      (builtRange) =>
        !rangesOverlap(range, builtRange) ||
        strictlyContains(range, builtRange) ||
        (isUnparsedPreservedRange(range) && sameRange(range, builtRange)),
    ),
  )
  const superseded = built.ranges.filter((range) =>
    retained.some(
      (candidate) =>
        strictlyContains(candidate.range, range) ||
        (isUnparsedPreservedRange(candidate.range) &&
          sameRange(candidate.range, range)),
    ),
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
      (isUnparsedPreservedRange(range) ||
        (range.to > parsedTo &&
          selectionTouches(state, range.from, range.to))) &&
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
