import { SuggestionLayerController } from '#editor/suggestion-layer-controller'
import type { SuggestionLayerOptions } from '#editor/suggestion-layer-types'

export type { TextSuggestion } from '#editor/suggestion-layer-range'

export function createSuggestionLayer(
  options?: SuggestionLayerOptions,
): SuggestionLayerController {
  return new SuggestionLayerController(options)
}
