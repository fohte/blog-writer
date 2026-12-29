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

type MemoTitleAndContent = {
  title: string
  content: string
}

function trimLeadingEmptyLines(content: string): string {
  let remaining = content
  while (remaining.length > 0) {
    const lineEnd = remaining.indexOf('\n')
    const line = (
      lineEnd < 0 ? remaining : remaining.slice(0, lineEnd)
    ).replace(/\r$/u, '')
    if (line.trim().length > 0) return remaining
    if (lineEnd < 0) return ''
    remaining = remaining.slice(lineEnd + 1)
  }
  return remaining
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

function splitMemoText(text: string): MemoTitleAndContent {
  const firstLineEnd = text.indexOf('\n')
  const firstLine =
    firstLineEnd < 0 ? text : text.slice(0, firstLineEnd).replace(/\r$/u, '')

  if (firstLine.trim().length === 0 || Array.from(firstLine).length > 60)
    return { title: '', content: text }

  const content =
    firstLineEnd < 0 ? '' : trimLeadingEmptyLines(text.slice(firstLineEnd + 1))

  return { title: firstLine, content }
}

function readMemo(id: string, memo: MemoData): Memo {
  const value = memo.get('content')
  const content = value instanceof Y.Text ? value : undefined
  const title = memo.get('title')
  const legacyText = memo.get('text')
  const isLegacy = content === undefined
  const order = memo.get('order')

  return {
    id,
    title: isLegacy || typeof title !== 'string' ? '' : title,
    contentText:
      content?.toJSON() ?? (typeof legacyText === 'string' ? legacyText : ''),
    ...(isLegacy
      ? {
          legacyText: typeof legacyText === 'string' ? legacyText : '',
        }
      : { content }),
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

  const { title, content } = splitMemoText(input.text)
  const memo = new Y.Map<unknown>()
  const memoContent = new Y.Text()
  doc.transact(() => {
    memo.set('title', title)
    memo.set('content', memoContent)
    memo.set('order', input.order)
    getMemosMap(doc).set(input.id, memo)
    if (content.length > 0) memoContent.insert(0, content)
  })

  return ok(readMemo(input.id, memo))
}

export function updateMemoTitle(
  doc: Y.Doc,
  id: string,
  title: string,
): Result<void, MemoNotFoundError> {
  return requireMemo(doc, id).map((memo) => {
    memo.set('title', title)
  })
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
