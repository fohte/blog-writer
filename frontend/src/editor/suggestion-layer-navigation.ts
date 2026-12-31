import { indentLess, indentMore } from '@codemirror/commands'
import { Facet } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

import {
  suggestionAtCursor,
  type SuggestionPosition,
} from '#editor/suggestion-layer-range'

export type SuggestionDirection = 'next' | 'previous'

// macOS reports the character Option+] types, and CodeMirror does not fall back to the key's base name there.
export const nextSuggestionKeys = [']', '‘']

// Matches the keys bound in the editor, since `code` names another physical key on a JIS keyboard.
// shortcut: no fallback to the physical key as CodeMirror has for non-Latin layouts on Windows and Linux; add it if such a layout is used.
export function isNextSuggestionKey(
  event: Pick<
    KeyboardEvent,
    'altKey' | 'ctrlKey' | 'key' | 'metaKey' | 'shiftKey'
  >,
): boolean {
  return (
    event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    nextSuggestionKeys.includes(event.key)
  )
}

// One suggestion layer is installed per editor, so this facet has one value.
export const suggestionStops = Facet.define<
  readonly SuggestionPosition[],
  readonly SuggestionPosition[]
>({
  combine: (values) => values[0] ?? [],
})

type LeadingSuggestions = {
  count: number
  /** No suggestion in the editor shows as open while one of these is. */
  open: boolean
  enter: (direction: SuggestionDirection) => void
}

/** Suggestions outside the editor that come before the body in the moving order. */
export const leadingSuggestions = Facet.define<
  LeadingSuggestions,
  LeadingSuggestions
>({
  combine: (values) =>
    values[0] ?? { count: 0, open: false, enter: () => undefined },
})

function adjacentStop(
  stops: readonly SuggestionPosition[],
  head: number,
  direction: SuggestionDirection,
): SuggestionPosition | undefined {
  if (direction === 'next') return stops.find(({ from }) => from > head)
  const start = suggestionAtCursor(stops, head)?.from ?? head
  return stops.findLast(({ from }) => from < start)
}

function moveToStop(view: EditorView, stop: SuggestionPosition): void {
  view.dispatch({ selection: { anchor: stop.from }, scrollIntoView: true })
  view.focus()
}

/** Moves to the first body suggestion going `next`, or to the last going `previous`. */
export function enterBodySuggestions(
  view: EditorView,
  direction: SuggestionDirection,
): boolean {
  const stops = view.state.facet(suggestionStops)
  const stop = direction === 'next' ? stops[0] : stops.at(-1)
  if (!stop) return false
  moveToStop(view, stop)
  return true
}

export function moveToAdjacentSuggestion(
  view: EditorView,
  direction: SuggestionDirection,
): boolean {
  const stop = adjacentStop(
    view.state.facet(suggestionStops),
    view.state.selection.main.head,
    direction,
  )
  if (stop) {
    moveToStop(view, stop)
    return true
  }
  const leading = view.state.facet(leadingSuggestions)
  if (leading.count === 0) return enterBodySuggestions(view, direction)
  leading.enter(direction)
  return true
}

export function moveToNextSuggestion(view: EditorView): boolean {
  return moveToAdjacentSuggestion(view, 'next')
}

export function indentListOrMoveToNextSuggestion(view: EditorView): boolean {
  const line = view.state.doc.lineAt(view.state.selection.main.head)
  if (isListLine(line.text) && indentMore(view)) {
    return true
  }
  return moveToNextSuggestion(view)
}

function isListLine(text: string): boolean {
  return /^\s*(?:[-*+]|\d+[.)])\s/.test(text)
}

export function dedentSelectedListLines(view: EditorView): boolean {
  const hasListLine = view.state.selection.ranges.some((range) => {
    for (let position = range.from; position <= range.to;) {
      const line = view.state.doc.lineAt(position)
      if ((range.empty || range.to > line.from) && isListLine(line.text)) {
        return true
      }
      position = line.to + 1
    }
    return false
  })

  return hasListLine && indentLess(view)
}
