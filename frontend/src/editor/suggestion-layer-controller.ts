import { isolateHistory } from '@codemirror/commands'
import {
  type Extension,
  Prec,
  StateEffect,
  StateField,
  Transaction,
} from '@codemirror/state'
import { EditorView, keymap, ViewPlugin } from '@codemirror/view'
import { err, ok, type Result } from 'neverthrow'

import {
  blockWidgetExclusionProviders,
  refreshBlockWidgetExclusions,
} from '#editor/markdown-block-widget-exclusions'
import {
  findFocusedSuggestion,
  findSuggestion,
} from '#editor/suggestion-layer-controller-utils'
import {
  indentListOrMoveToNextSuggestion,
  leadingSuggestions,
  moveToAdjacentSuggestion,
  moveToNextSuggestion,
  nextSuggestionKeys,
  type SuggestionDirection,
  suggestionStops,
} from '#editor/suggestion-layer-navigation'
import {
  focusForSelection,
  mapRange,
  rangesOverlap,
  type SuggestionLayerError,
  type SuggestionLayerState,
  type SuggestionPosition,
  type TextSuggestion,
  validateSuggestions,
} from '#editor/suggestion-layer-range'
import {
  type GetSuggestionLayerSnapshot,
  registerSuggestionLayer,
  suggestionLayerSnapshots,
} from '#editor/suggestion-layer-registry'
import { SuggestionRangeTracker } from '#editor/suggestion-layer-tracking'
import type { SuggestionLayerOptions } from '#editor/suggestion-layer-types'
import {
  createSuggestionDecorations,
  suggestionActionsPresentation,
  suggestionLayerTheme,
} from '#editor/suggestion-layer-view'

type ScopedEffect<Value> = { scope: symbol; value: Value }

const removeSuggestion = StateEffect.define<ScopedEffect<string>>()

export class SuggestionLayerController<Metadata = unknown> {
  readonly extension: Extension
  private readonly effectScope = Symbol()
  private readonly replaceSuggestions =
    StateEffect.define<ScopedEffect<readonly TextSuggestion<Metadata>[]>>()
  private view: EditorView | null = null
  private readonly stateField: StateField<SuggestionLayerState<Metadata>>
  private readonly trackedRanges = new SuggestionRangeTracker()
  private readonly getSuggestionLayerSnapshot: GetSuggestionLayerSnapshot =
    () => {
      const state = this.view?.state.field(this.stateField, false)
      return {
        suggestions: state?.suggestions ?? [],
      }
    }

  constructor(private readonly options: SuggestionLayerOptions<Metadata> = {}) {
    this.stateField = StateField.define<SuggestionLayerState<Metadata>>({
      create: (state) => {
        const suggestions = validateSuggestions(
          options.initialSuggestions ?? [],
          state.doc.length,
        ).match(
          (validSuggestions) => validSuggestions,
          () => [],
        )
        return {
          suggestions,
          focusedId: focusForSelection(suggestions, state.selection.main.head),
        }
      },
      update: (value, transaction) => {
        let suggestions = value.suggestions
        let hasEffects = false

        for (const effect of transaction.effects) {
          if (
            effect.is(this.replaceSuggestions) &&
            effect.value.scope === this.effectScope
          ) {
            suggestions = effect.value.value
            hasEffects = true
          }
          if (
            effect.is(removeSuggestion) &&
            effect.value.scope === this.effectScope
          ) {
            suggestions = suggestions.filter(
              ({ id }) => id !== effect.value.value,
            )
            hasEffects = true
          }
        }

        if (transaction.docChanged) {
          const changedRanges: Array<[number, number]> = []
          transaction.changes.iterChangedRanges((fromA, toA) => {
            changedRanges.push([fromA, toA])
          })
          suggestions = suggestions.flatMap((suggestion) => {
            const range = mapRange(
              suggestion,
              transaction.changes,
              changedRanges,
            )
            return range ? [{ ...suggestion, ...range }] : []
          })
        }

        const focusedId = focusForSelection(
          suggestions,
          transaction.newSelection.main.head,
        )
        if (
          !hasEffects &&
          focusedId === value.focusedId &&
          (!transaction.docChanged || value.suggestions.length === 0)
        ) {
          return value
        }

        return {
          suggestions,
          focusedId,
        }
      },
      provide: (field) => {
        return [
          EditorView.decorations.compute(
            [
              field,
              suggestionActionsPresentation,
              suggestionStops,
              leadingSuggestions,
            ],
            (state) =>
              createSuggestionDecorations(
                state.field(field),
                state,
                this,
                options.display ?? 'marker',
              ),
          ),
          blockWidgetExclusionProviders.from(
            field,
            (value) => () =>
              value.suggestions.map(({ from, to }) => ({ from, to })),
          ),
        ]
      },
    })

    this.extension = [
      this.stateField,
      suggestionStops.compute(
        [this.stateField],
        (state) => state.field(this.stateField).suggestions,
      ),
      ViewPlugin.define((view) => {
        this.view = view
        const unregister = registerSuggestionLayer(
          view,
          this.getSuggestionLayerSnapshot,
        )
        return {
          destroy: () => {
            unregister()
            if (this.view === view) {
              this.view = null
              this.trackedRanges.clear()
            }
          },
        }
      }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          this.trackedRanges.map(update.changes)
        }
      }),
      Prec.highest(
        keymap.of([{ key: 'Tab', run: () => this.acceptFocusedSuggestion() }]),
      ),
      Prec.high(
        keymap.of([
          { key: 'Tab', run: indentListOrMoveToNextSuggestion },
          { key: 'Escape', run: () => this.rejectFocusedSuggestion() },
          ...nextSuggestionKeys.map((key) => ({
            key: `Alt-${key}`,
            run: moveToNextSuggestion,
          })),
        ]),
      ),
      suggestionLayerTheme,
    ]
  }

  setSuggestions(
    suggestions: readonly TextSuggestion<Metadata>[],
  ): Result<void, SuggestionLayerError> {
    const view = this.view
    if (!view) return err({ type: 'not-mounted' })
    const validation = validateSuggestions(suggestions, view.state.doc.length)
    if (validation.isErr()) return err(validation.error)
    view.dispatch({
      effects: [
        this.replaceSuggestions.of({
          scope: this.effectScope,
          value: validation.value,
        }),
        refreshBlockWidgetExclusions.of(null),
      ],
    })
    return ok(undefined)
  }

  addSuggestion(
    suggestion: TextSuggestion<Metadata>,
  ): Result<void, SuggestionLayerError> {
    const suggestions =
      this.view?.state.field(this.stateField, false)?.suggestions ?? []
    return this.setSuggestions([...suggestions, suggestion])
  }

  getSuggestions(): readonly TextSuggestion<Metadata>[] {
    return this.view?.state.field(this.stateField, false)?.suggestions ?? []
  }

  overlapsOtherLayer(position: SuggestionPosition): boolean {
    const view = this.view
    if (!view) return false

    for (const getRanges of suggestionLayerSnapshots(view)) {
      if (getRanges === this.getSuggestionLayerSnapshot) continue
      const { suggestions } = getRanges()
      if (suggestions.some((range) => rangesOverlap(range, position))) {
        return true
      }
    }

    return false
  }

  accept(id: string): void {
    const view = this.view
    const suggestion = findSuggestion(this.view, this.stateField, id)
    if (!view || !suggestion) return

    view.dispatch({
      changes: {
        from: suggestion.from,
        to: suggestion.to,
        insert: suggestion.replacement,
      },
      effects: [
        removeSuggestion.of({ scope: this.effectScope, value: id }),
        refreshBlockWidgetExclusions.of(null),
      ],
      annotations: [
        Transaction.userEvent.of('input.type'),
        isolateHistory.of('full'),
      ],
    })
    view.focus()
    const acceptedRange =
      this.options.trackAcceptedRanges === true
        ? this.trackedRanges.track({
            from: suggestion.from,
            to: suggestion.from + suggestion.replacement.length,
          })
        : undefined
    this.options.onResolve?.(suggestion, 'accept', acceptedRange)
  }

  reject(id: string): void {
    const view = this.view
    const suggestion = findSuggestion(this.view, this.stateField, id)
    if (!view || !suggestion) return
    view.dispatch({
      effects: [
        removeSuggestion.of({ scope: this.effectScope, value: id }),
        refreshBlockWidgetExclusions.of(null),
      ],
    })
    view.focus()
    this.options.onResolve?.(suggestion, 'reject')
  }

  focus(id: string): void {
    const suggestion = findSuggestion(this.view, this.stateField, id)
    if (!suggestion || !this.view) return
    this.view.dispatch({
      selection: { anchor: suggestion.from },
      scrollIntoView: true,
    })
    this.view.focus()
  }

  private acceptFocusedSuggestion(): boolean {
    const focused = findFocusedSuggestion(this.view, this.stateField)
    if (!focused) return false
    this.accept(focused.id)
    return true
  }

  moveFocus(direction: SuggestionDirection): void {
    if (this.view) moveToAdjacentSuggestion(this.view, direction)
  }

  private rejectFocusedSuggestion(): boolean {
    const focused = findFocusedSuggestion(this.view, this.stateField)
    if (!focused) return false
    this.reject(focused.id)
    return true
  }
}
