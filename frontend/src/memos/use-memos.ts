import type { Result } from 'neverthrow'
import { useMemo, useSyncExternalStore } from 'react'
import { v7 } from 'uuid'
import * as Y from 'yjs'

import type { Memo } from '#article/index'
import {
  addMemo,
  dismissMemo,
  listMemos,
  observeMemos,
  restoreMemo,
  updateMemoOrder,
  updateMemoTitle,
} from '#article/index'

type MemoSnapshot = {
  memos: Memo[]
}

type MemoStore = {
  getSnapshot: () => MemoSnapshot
  subscribe: (listener: () => void) => () => void
}

const EMPTY_MEMO_SNAPSHOT: MemoSnapshot = { memos: [] }
const unsubscribeFromEmptyStore = () => {}
const EMPTY_MEMO_STORE: MemoStore = {
  getSnapshot: () => EMPTY_MEMO_SNAPSHOT,
  subscribe: () => unsubscribeFromEmptyStore,
}

function haveSameMemos(left: Memo[], right: Memo[]): boolean {
  return (
    left.length === right.length &&
    left.every((memo, index) => {
      const otherMemo = right[index]
      return (
        otherMemo !== undefined &&
        memo.id === otherMemo.id &&
        memo.title === otherMemo.title &&
        memo.content?.toJSON() === otherMemo.content?.toJSON() &&
        memo.legacyText === otherMemo.legacyText &&
        memo.order === otherMemo.order &&
        memo.state.kind === otherMemo.state.kind
      )
    })
  )
}

function readMemoSnapshot(doc: Y.Doc): MemoSnapshot {
  return { memos: listMemos(doc) }
}

function createMemoStore(doc: Y.Doc): MemoStore {
  let snapshot = readMemoSnapshot(doc)
  const listeners = new Set<() => void>()
  let stopObservingMemos: (() => void) | undefined

  const refresh = () => {
    const nextSnapshot = readMemoSnapshot(doc)
    if (haveSameMemos(snapshot.memos, nextSnapshot.memos)) return
    snapshot = nextSnapshot
    for (const listener of listeners) listener()
  }
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      if (listeners.size === 0) {
        stopObservingMemos = observeMemos(doc, refresh)
      }
      listeners.add(listener)
      snapshot = readMemoSnapshot(doc)

      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          stopObservingMemos?.()
          stopObservingMemos = undefined
        }
      }
    },
  }
}

const OPERATION_ERROR = 'メモを更新できませんでした。'

function toOperationError<T, E>(result: Result<T, E>): string | undefined {
  return result.match(
    () => undefined,
    () => OPERATION_ERROR,
  )
}

export function useMemoSnapshot(doc: Y.Doc | undefined): Memo[] {
  const store = useMemo(
    () => (doc === undefined ? EMPTY_MEMO_STORE : createMemoStore(doc)),
    [doc],
  )
  const { memos } = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  )

  return memos
}

export function useMemos(doc: Y.Doc) {
  const memos = useMemoSnapshot(doc)

  return {
    memos,
    add: (text: string): string | undefined => {
      const result = addMemo(doc, {
        id: v7(),
        text,
        order: listMemos(doc).length,
      })

      return toOperationError(result)
    },
    move: (id: string, direction: 'up' | 'down'): string | undefined => {
      const current = listMemos(doc)
      const memo = current.find((candidate) => candidate.id === id)
      if (memo === undefined) return undefined
      // Deleted memos stay in the same ordered document but are listed separately.
      const peers = current.filter(
        (candidate) => candidate.state.kind === memo.state.kind,
      )
      const peerIndex = peers.indexOf(memo)
      const neighbor = peers[direction === 'up' ? peerIndex - 1 : peerIndex + 1]
      if (neighbor === undefined) return undefined

      const reordered = current.filter((candidate) => candidate !== memo)
      const neighborIndex = reordered.indexOf(neighbor)
      reordered.splice(
        direction === 'up' ? neighborIndex : neighborIndex + 1,
        0,
        memo,
      )

      const results = doc.transact(() =>
        reordered.map((orderedMemo, order) =>
          updateMemoOrder(doc, orderedMemo.id, order),
        ),
      )
      const errors = results.map(toOperationError)

      return errors.find((error) => error !== undefined)
    },
    dismiss: (id: string): string | undefined => {
      const result = dismissMemo(doc, id)
      return toOperationError(result)
    },
    restore: (id: string): string | undefined => {
      const result = restoreMemo(doc, id)
      return toOperationError(result)
    },
    updateTitle: (id: string, title: string): string | undefined => {
      const result = updateMemoTitle(doc, id, title)
      return toOperationError(result)
    },
  }
}
