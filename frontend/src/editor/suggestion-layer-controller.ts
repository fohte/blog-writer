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
import { acceptedSuggestionCursor } from '#editor/suggestion-layer-cursor'
import {
  dedentSelectedListLines,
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
  type SuggestionLayerError,
  type SuggestionLayerState,
  type TextSuggestion,
  validateSuggestions,
} from '#editor/suggestion-layer-range'
import type { SuggestionLayerOptions } from '#editor/suggestion-layer-types'
import {
  createSuggestionDecorations,
  suggestionActionsPresentation,
  suggestionLayerTheme,
} from '#editor/suggestion-layer-view'

export class SuggestionLayerController {
  readonly extension: Extension
  private readonly removeSuggestion = StateEffect.define<string>()
  private readonly replaceSuggestions =
    StateEffect.define<readonly TextSuggestion[]>()
  private view: EditorView | null = null
  private readonly stateField: StateField<SuggestionLayerState>

  constructor(private readonly options: SuggestionLayerOptions = {}) {
    this.stateField = StateField.define<SuggestionLayerState>({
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
          if (effect.is(this.replaceSuggestions)) {
            suggestions = effect.value
            hasEffects = true
          }
          if (effect.is(this.removeSuggestion)) {
            suggestions = suggestions.filter(({ id }) => id !== effect.value)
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
              createSuggestionDecorations(state.field(field), state, this),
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
        return {
          destroy: () => {
            if (this.view === view) {
              this.view = null
            }
          },
        }
      }),
      Prec.highest(
        keymap.of([{ key: 'Tab', run: () => this.acceptFocusedSuggestion() }]),
      ),
      Prec.high(
        keymap.of([
          { key: 'Tab', run: indentListOrMoveToNextSuggestion },
          { key: 'Shift-Tab', run: dedentSelectedListLines },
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
    suggestions: readonly TextSuggestion[],
  ): Result<void, SuggestionLayerError> {
    const view = this.view
    if (!view) return err({ type: 'not-mounted' })
    const validation = validateSuggestions(suggestions, view.state.doc.length)
    if (validation.isErr()) return err(validation.error)
    view.dispatch({
      effects: [
        this.replaceSuggestions.of(validation.value),
        refreshBlockWidgetExclusions.of(null),
      ],
    })
    return ok(undefined)
  }

  getSuggestions(): readonly TextSuggestion[] {
    return this.view?.state.field(this.stateField, false)?.suggestions ?? []
  }

  accept(id: string): void {
    const view = this.view
    const suggestion = findSuggestion(this.view, this.stateField, id)
    if (!view || !suggestion) return

    const changes = {
      from: suggestion.from,
      to: suggestion.to,
      insert: suggestion.replacement,
    }
    const preview = view.state.update({ changes })
    let replacementEnd = preview.changes.mapPos(suggestion.to, 1)
    while (
      replacementEnd > suggestion.from &&
      /[\r\n]/u.test(preview.state.sliceDoc(replacementEnd - 1, replacementEnd))
    ) {
      replacementEnd -= 1
    }
    const cursor = acceptedSuggestionCursor(preview.state, replacementEnd)

    view.dispatch({
      changes,
      selection: { anchor: cursor },
      scrollIntoView: true,
      effects: [
        this.removeSuggestion.of(id),
        refreshBlockWidgetExclusions.of(null),
      ],
      annotations: [
        Transaction.userEvent.of('input.type'),
        isolateHistory.of('full'),
      ],
    })
    view.focus()
    this.options.onResolve?.(suggestion, 'accept')
  }

  reject(id: string): void {
    const view = this.view
    const suggestion = findSuggestion(this.view, this.stateField, id)
    if (!view || !suggestion) return
    view.dispatch({
      effects: [
        this.removeSuggestion.of(id),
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
