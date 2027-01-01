import { Result, type ResultAsync } from 'neverthrow'
import * as Y from 'yjs'

import {
  type SyncClientError,
  toSyncClientError,
} from '#lib/sync-client-errors'
import { readRecord } from '#lib/sync-client-local-article'

const toDoc = Result.fromThrowable((updates: Uint8Array[]) => {
  const doc = new Y.Doc()
  doc.transact(() => {
    for (const update of updates) Y.applyUpdate(doc, update)
  })
  return doc
}, toSyncClientError)

/**
 * Reads the copies of the articles on this device without opening them. A read
 * takes a moment: until `onLoad` is called, a copy is what it was before, or
 * undefined if it has not been read yet.
 */
export const createStoredCopyReader = (
  readUpdates: (docId: string) => ResultAsync<Uint8Array[], SyncClientError>,
  readEditTime: (articleId: string) => unknown,
  onLoad: () => void,
) => {
  const copies = new Map<string, { version: string; doc: Y.Doc | undefined }>()
  let reading = 0
  // Once for the whole batch, as each call renders the whole list again.
  const finish = () => {
    reading -= 1
    if (reading === 0) onLoad()
  }

  return (articleId: string) => {
    const record = readRecord(articleId)
    if (record === null) return undefined
    const cached = copies.get(articleId)
    // The record changes with every edit made on this device, in any tab, and
    // the edit time with one made elsewhere.
    // shortcut: the edit time can arrive before the content does. A copy read
    // offline in between stays stale after another tab receives the content,
    // until a reload. Track received content if that gets noticed.
    const version = `${record} ${String(readEditTime(articleId))}`
    if (cached?.version === version) return cached.doc
    const copy = { version, doc: cached?.doc }
    copies.set(articleId, copy)
    reading += 1
    void readUpdates(articleId)
      .andThen(toDoc)
      .match(
        (doc) => {
          copy.doc = doc
          finish()
        },
        (error) => {
          console.warn('Reading a stored article failed', error)
          finish()
        },
      )
    return copy.doc
  }
}
