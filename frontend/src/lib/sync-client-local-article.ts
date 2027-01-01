import { Result } from 'neverthrow'
import { v7 } from 'uuid'
import * as Y from 'yjs'

import type { LocalPersistence } from '#lib/sync-client-document'
import type { BeginSaveCheck } from '#lib/sync-client-save-check'

// localStorage, so that it can be read without opening the article's database.
const storageKey = (articleId: string) =>
  `blog-writer.local-article.${articleId}`

// Any other value means unsent.
const RECEIVED = 'received'

const ignore = () => undefined

export const readRecord = (articleId: string) =>
  Result.fromThrowable(() =>
    localStorage.getItem(storageKey(articleId)),
  )().unwrapOr(null)

const writeRecord = (articleId: string, value: string) => {
  Result.fromThrowable(() => {
    localStorage.setItem(storageKey(articleId), value)
  })().match(ignore, () => {
    // A stale "received" would hide an unsent edit, whereas a stored copy
    // without a record is marked unsent the next time it is loaded.
    Result.fromThrowable(() => {
      localStorage.removeItem(storageKey(articleId))
    })().match(ignore, ignore)
  })
}

// Unique per edit, so that a save check can tell that one happened meanwhile,
// including one made in another tab.
export const markUnsent = (articleId: string) => {
  writeRecord(articleId, v7())
}

const isOnDevice = (articleId: string) => readRecord(articleId) !== null

/**
 * Whether this device may hold content of the article that the server does not.
 * Without a record, only a database can hold any; `storedIds` is undefined
 * where those cannot be listed.
 */
export const mayBeUnsent = (
  articleId: string,
  storedIds: ReadonlySet<string> | undefined,
) => {
  const record = readRecord(articleId)
  if (record === null) return storedIds?.has(articleId) ?? true
  return record !== RECEIVED
}

// What this tab received has no record until the server confirms it.
export const isAvailableLocally = (
  articleId: string,
  syncedAt: number | undefined,
) => syncedAt !== undefined || isOnDevice(articleId)

/**
 * Records the edits made to the article and returns the save check for its
 * connections. Call before connecting waits on `persistence`, so that a stored
 * copy is recorded before it is sent.
 */
export const trackLocalArticle = (
  articleId: string,
  doc: Y.Doc,
  persistence: LocalPersistence,
): BeginSaveCheck => {
  doc.on('update', (_update, _origin, _doc, transaction) => {
    if (transaction.local) markUnsent(articleId)
  })

  const recordStoredCopy = () => {
    const isEmpty = Y.decodeStateVector(Y.encodeStateVector(doc)).size === 0
    if (!isEmpty && !isOnDevice(articleId)) markUnsent(articleId)
  }
  if (persistence.synced) recordStoredCopy()
  else persistence.on('synced', recordStoredCopy)

  return () => {
    const atConnect = readRecord(articleId)
    return () => {
      // shortcut: an edit another tab recorded just before `atConnect` but has
      // not delivered yet is counted as saved.
      if (readRecord(articleId) === atConnect) writeRecord(articleId, RECEIVED)
    }
  }
}
