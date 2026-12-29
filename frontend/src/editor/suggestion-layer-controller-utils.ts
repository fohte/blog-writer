import type { StateField } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'

import type {
  SuggestionLayerState,
  TextSuggestion,
} from '#editor/suggestion-layer-range'

export function findSuggestion(
  view: EditorView | null,
  stateField: StateField<SuggestionLayerState>,
  id: string,
): TextSuggestion | undefined {
  return view?.state
    .field(stateField, false)
    ?.suggestions.find((suggestion) => suggestion.id === id)
}

export function findFocusedSuggestion(
  view: EditorView | null,
  stateField: StateField<SuggestionLayerState>,
): TextSuggestion | undefined {
  const state = view?.state.field(stateField, false)
  return state?.suggestions.find(({ id }) => id === state.focusedId)
}
