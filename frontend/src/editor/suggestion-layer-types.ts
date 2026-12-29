import type {
  SuggestionDecision,
  TextSuggestion,
} from '#editor/suggestion-layer-range'

export interface SuggestionLayerOptions<Metadata = unknown> {
  initialSuggestions?: readonly TextSuggestion<Metadata>[]
  onResolve?: (
    suggestion: TextSuggestion<Metadata>,
    decision: SuggestionDecision,
  ) => void
}
