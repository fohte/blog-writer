import type { Extension } from '@codemirror/state'
import { ViewPlugin } from '@codemirror/view'
import * as Y from 'yjs'

import {
  listPendingProposalSuggestions,
  observeProposals,
  setProposalStatus,
} from '#article/index'
import type { TextSuggestion } from '#editor/suggestion-layer'
import { createSuggestionLayer } from '#editor/suggestion-layer'
import { rangesOverlap } from '#editor/suggestion-layer-range'

function sameSuggestions(
  left: readonly TextSuggestion[],
  right: readonly TextSuggestion[],
): boolean {
  return (
    left.length === right.length &&
    left.every((suggestion, index) => {
      const other = right[index]
      return (
        other !== undefined &&
        suggestion.id === other.id &&
        suggestion.from === other.from &&
        suggestion.to === other.to &&
        suggestion.replacement === other.replacement &&
        suggestion.note === other.note
      )
    })
  )
}

export function storedProposalExtension(doc: Y.Doc): Extension {
  const layer = createSuggestionLayer({
    initialSuggestions: listPendingProposalSuggestions(doc),
    onResolve: (suggestion, decision) => {
      setProposalStatus(
        doc,
        suggestion.id,
        decision === 'accept' ? 'accepted' : 'rejected',
      )
    },
  })

  return [
    layer.extension,
    ViewPlugin.define(() => {
      let destroyed = false
      let refreshQueued = false

      const refresh = () => {
        refreshQueued = false
        if (destroyed) return
        const applicable = listPendingProposalSuggestions(doc).filter(
          (suggestion, index, suggestions) =>
            !suggestions
              .slice(0, index)
              .some((previous) => rangesOverlap(previous, suggestion)) &&
            !layer.overlapsOtherLayer(suggestion),
        )
        if (sameSuggestions(layer.getSuggestions(), applicable)) return
        layer.setSuggestions(applicable).match(
          () => undefined,
          (error) => {
            console.warn('Could not refresh stored article proposals', error)
          },
        )
      }
      const scheduleRefresh = () => {
        if (refreshQueued || destroyed) return
        refreshQueued = true
        queueMicrotask(refresh)
      }
      const unobserve = observeProposals(doc, scheduleRefresh)
      queueMicrotask(scheduleRefresh)

      return {
        update: (update) => {
          if (
            update.docChanged ||
            update.transactions.some(
              (transaction) => transaction.effects.length > 0,
            )
          ) {
            scheduleRefresh()
          }
        },
        destroy: () => {
          destroyed = true
          unobserve()
        },
      }
    }),
  ]
}
