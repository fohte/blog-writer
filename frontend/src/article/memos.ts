import { err, ok, Result } from 'neverthrow'
import * as Y from 'yjs'

import {
  InvalidMemoError,
  MemoAlreadyExistsError,
  MemoNotFoundError,
} from '#article/errors'
import type { Memo, MemoData, MemoState } from '#article/types'

type AddMemoInput = {
  id: string
  text: string
  order: number
}

function getMemosMap(doc: Y.Doc): Y.Map<MemoData> {
  return doc.getMap('memos')
}

export function observeMemos(doc: Y.Doc, listener: () => void): () => void {
  const memos = getMemosMap(doc)
  memos.observeDeep(listener)

  return () => {
    memos.unobserveDeep(listener)
  }
}

function getMemoMap(doc: Y.Doc, id: string): MemoData | undefined {
  return getMemosMap(doc).get(id)
}

function memoState(memo: MemoData): MemoState {
  return memo.get('dismissed') === true
    ? { kind: 'dismissed' }
    : { kind: 'unorganized' }
}

function readMemo(id: string, memo: MemoData): Memo {
  const text = memo.get('text')
  const order = memo.get('order')

  return {
    id,
    text: typeof text === 'string' ? text : '',
    order: typeof order === 'number' ? order : 0,
    state: memoState(memo),
  }
}

function requireMemo(
  doc: Y.Doc,
  id: string,
): Result<MemoData, MemoNotFoundError> {
  const memo = getMemoMap(doc, id)
  return memo ? ok(memo) : err(new MemoNotFoundError(id))
}

export function listMemos(doc: Y.Doc): Memo[] {
  return [...getMemosMap(doc).entries()]
    .map(([id, memo]) => readMemo(id, memo))
    .sort(
      (left, right) =>
        left.order - right.order ||
        (left.id < right.id ? -1 : left.id > right.id ? 1 : 0),
    )
}

export function addMemo(
  doc: Y.Doc,
  input: AddMemoInput,
): Result<Memo, InvalidMemoError | MemoAlreadyExistsError> {
  if (input.id.length === 0)
    return err(new InvalidMemoError('Memo ID must not be empty'))
  if (!Number.isFinite(input.order))
    return err(new InvalidMemoError('Memo order must be finite'))
  if (getMemoMap(doc, input.id))
    return err(new MemoAlreadyExistsError(input.id))

  const memo = new Y.Map<unknown>()
  memo.set('text', input.text)
  memo.set('order', input.order)
  getMemosMap(doc).set(input.id, memo)

  return ok(readMemo(input.id, memo))
}

export function updateMemoOrder(
  doc: Y.Doc,
  id: string,
  order: number,
): Result<void, InvalidMemoError | MemoNotFoundError> {
  if (!Number.isFinite(order))
    return err(new InvalidMemoError('Memo order must be finite'))
  return requireMemo(doc, id).map((memo) => {
    memo.set('order', order)
  })
}

export function dismissMemo(
  doc: Y.Doc,
  id: string,
): Result<void, MemoNotFoundError> {
  return requireMemo(doc, id).map((memo) => {
    memo.set('dismissed', true)
  })
}

export function restoreMemo(
  doc: Y.Doc,
  id: string,
): Result<void, MemoNotFoundError> {
  return requireMemo(doc, id).map((memo) => {
    memo.delete('dismissed')
  })
}

export function getMemoState(
  doc: Y.Doc,
  id: string,
): Result<MemoState, MemoNotFoundError> {
  return requireMemo(doc, id).map(memoState)
}
