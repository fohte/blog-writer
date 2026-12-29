export type {
  MarkdownEditorHandle,
  MarkdownEditorProps,
} from '#components/markdown-editor'
export { MarkdownEditor } from '#components/markdown-editor'
export { moveConflictExtension } from '#editor/move-conflict-extension'
export { storedProposalExtension } from '#editor/stored-proposal-extension'
export {
  createSuggestionLayer,
  type SuggestionDecision,
  type SuggestionLayerController,
  type SuggestionLayerError,
  type SuggestionLayerOptions,
  type SuggestionPosition,
  type TextSuggestion,
  type TrackedSuggestionRange,
} from '#editor/suggestion-layer'
export { suggestionActionsPresentation } from '#editor/suggestion-layer-view'
