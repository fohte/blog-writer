import type {
  SuggestionDecision,
  TextSuggestion,
} from '#editor/suggestion-layer-range'

export interface SuggestionLayerOptions {
  initialSuggestions?: readonly TextSuggestion[]
  onResolve?: (suggestion: TextSuggestion, decision: SuggestionDecision) => void
}
