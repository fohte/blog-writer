import { ResultAsync } from 'neverthrow'

import { toSyncClientError } from '#lib/sync-client-errors'

// The object store y-indexeddb keeps a document's updates in.
const UPDATES_STORE = 'updates'

/** The names of the databases on this device. Errs where the browser cannot list them. */
export const listStoredDocumentIds = () =>
  ResultAsync.fromPromise(
    // `async`, so that a browser without `databases()` rejects instead of throwing.
    (async () => indexedDB.databases())(),
    toSyncClientError,
  ).map((databases) =>
    databases.flatMap(({ name }) => (name === undefined ? [] : [name])),
  )

/**
 * The updates stored for `docId`, read without creating or changing its
 * database. y-indexeddb would write to it just by opening it. Errs if there is
 * no database.
 */
export const readStoredUpdates = (docId: string) =>
  ResultAsync.fromPromise(
    new Promise<Uint8Array[]>((resolve, reject) => {
      const open = indexedDB.open(docId)
      // Only a missing database needs an upgrade, and aborting keeps it missing.
      open.onupgradeneeded = () => open.transaction?.abort()
      open.onerror = () => {
        reject(toSyncClientError(open.error))
      }
      open.onsuccess = () => {
        const database = open.result
        if (!database.objectStoreNames.contains(UPDATES_STORE)) {
          database.close()
          resolve([])
          return
        }
        const read = database
          .transaction(UPDATES_STORE, 'readonly')
          .objectStore(UPDATES_STORE)
          .getAll()
        read.onsuccess = () => {
          database.close()
          const stored: unknown[] = read.result
          resolve(stored.filter((update) => update instanceof Uint8Array))
        }
        read.onerror = () => {
          database.close()
          reject(toSyncClientError(read.error))
        }
      }
    }),
    toSyncClientError,
  )
