import type { ChangeSet, EditorSelection, Extension } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import type { Result } from 'neverthrow'

import type { InvalidBlockMoveError } from '#article/errors'
import type { MoveBlockInput, MoveBlockResult } from '#article/move-block'

export type TextHistoryEntry = {
  kind: 'text'
  inverse: ChangeSet
  selectionBefore: EditorSelection
  selectionAfter: EditorSelection
  userEvent: string | undefined
  time: number
  isolateBefore: boolean
  isolateAfter: boolean
  failure?: string
}

type MoveHistoryEntry = {
  kind: 'move'
  move: MoveBlockResult
  requiresValidation?: true
  failure?: string
}

export type HistoryEntry = TextHistoryEntry | MoveHistoryEntry

export type HistoryStateValue = {
  undo: HistoryEntry[]
  redo: HistoryEntry[]
  groupBarrier: boolean
}

export type TextHistoryStep = {
  direction: 'undo' | 'redo'
  entry: TextHistoryEntry
  beforeState: ReadonlyMap<number, number>
}

export type MoveHistoryFailure = {
  operation: 'move' | 'undo' | 'redo'
  error: InvalidBlockMoveError
}

export type MoveHistoryStep = {
  direction: 'undo' | 'redo'
  move: MoveBlockResult
  beforeState: ReadonlyMap<number, number>
}

export interface MoveHistory {
  extension: Extension
  onError(
    listener: (failure: MoveHistoryFailure | undefined) => void,
  ): () => void
  move(
    input: MoveBlockInput,
    view: EditorView,
  ): Result<MoveBlockResult, InvalidBlockMoveError>
  undo(view: EditorView): Result<boolean, InvalidBlockMoveError>
  redo(view: EditorView): Result<boolean, InvalidBlockMoveError>
  destroy(): void
}
