import { err, ok, Result } from 'neverthrow'
import { IndexeddbPersistence } from 'y-indexeddb'
import { WebsocketProvider } from 'y-websocket'
import * as Y from 'yjs'

import { observeMoveConflicts } from '#article/move-conflicts'
import type { SyncClientOptions, SyncState } from '#lib/sync-client'
import { SyncClientError, toSyncClientError } from '#lib/sync-client-errors'
import { trackLocalArticle } from '#lib/sync-client-local-article'
import {
  type BeginSaveCheck,
  checkSavedOnConnect,
} from '#lib/sync-client-save-check'

export const ARTICLE_INDEX_DOC_ID = 'article-index'

export interface LocalPersistence {
  synced: boolean
  on(event: 'synced', listener: () => void): void
}

export interface WebsocketConnection {
  synced: boolean
  wsconnected: boolean
  wsconnecting: boolean
  onConnectionClose(listener: () => void): void
  onStatus(
    listener: (event: {
      status: 'connected' | 'connecting' | 'disconnected'
    }) => void,
  ): void
  onSync(listener: (isSynced: boolean) => void): void
  destroy(): void
}

type SyncDocumentEvent = 'status' | 'connection-close' | 'connected' | 'error'

export type SyncDocument = {
  doc: Y.Doc
  persistence: LocalPersistence
  status: SyncState
  /**
   * Last time this tab was in sync with the server, counting updates made while
   * connected because y-websocket does not acknowledge individual updates.
   * Kept in memory, so unset after a reload.
   */
  syncedAt: number | undefined
  /** False until the local copy is loaded and the server has either sent its state or proved unreachable. */
  settled: boolean
  /** Grows every time a connection attempt fails or an open connection drops. */
  connectionFailureCount: number
  connectProvider: () => Result<void, SyncClientError>
  reconnect: () => void
  notifyError: (error: SyncClientError) => void
  destroy: () => void
  subscribe: (
    listener: (event: SyncDocumentEvent, error?: SyncClientError) => void,
  ) => () => void
}

const createWebsocketUrl = () => {
  const pageUrl =
    typeof window === 'undefined' ? 'http://localhost/' : window.location.href
  const url = new URL('/api/sync', pageUrl)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return url.toString()
}

export const createLocalPersistence = (docId: string, doc: Y.Doc) =>
  new IndexeddbPersistence(docId, doc)

export const createWebsocketConnection = (
  url: string,
  docId: string,
  doc: Y.Doc,
  beginSaveCheck?: BeginSaveCheck,
): WebsocketConnection => {
  const provider = new WebsocketProvider(url, docId, doc)
  if (beginSaveCheck) checkSavedOnConnect(provider, beginSaveCheck)
  return {
    get synced() {
      return provider.synced
    },
    get wsconnected() {
      return provider.wsconnected
    },
    get wsconnecting() {
      return provider.wsconnecting
    },
    onConnectionClose: (listener) => provider.on('connection-close', listener),
    onStatus: (listener) => provider.on('status', listener),
    onSync: (listener) => provider.on('sync', listener),
    destroy: () => {
      provider.destroy()
      // Its timer would otherwise run until the document is destroyed.
      provider.awareness.destroy()
    },
  }
}

export const buildSyncDocument = (options: SyncClientOptions, docId: string) =>
  Result.fromThrowable(() => options.createDoc(), toSyncClientError)().andThen(
    (doc) => {
      const observerResult = Result.fromThrowable(
        () =>
          docId === ARTICLE_INDEX_DOC_ID ? () => {} : observeMoveConflicts(doc),
        toSyncClientError,
      )()
      if (observerResult.isErr()) {
        doc.destroy()
        return err(observerResult.error)
      }
      const stopObservingMoveConflicts = observerResult.value

      const persistenceResult = Result.fromThrowable(
        () => options.createPersistence(docId, doc),
        toSyncClientError,
      )()
      if (persistenceResult.isErr()) {
        stopObservingMoveConflicts()
        doc.destroy()
        return err(persistenceResult.error)
      }

      const documentResult = Result.fromThrowable(() => {
        const beginSaveCheck =
          docId === ARTICLE_INDEX_DOC_ID
            ? undefined
            : trackLocalArticle(docId, doc, persistenceResult.value)
        return makeSyncDocument(
          doc,
          persistenceResult.value,
          () =>
            options.createWebsocketProvider(
              createWebsocketUrl(),
              docId,
              doc,
              beginSaveCheck,
            ),
          stopObservingMoveConflicts,
          options.now,
        )
      }, toSyncClientError)()
      if (documentResult.isErr()) {
        stopObservingMoveConflicts()
        doc.destroy()
        return err(documentResult.error)
      }
      const document = documentResult.value
      if (docId === ARTICLE_INDEX_DOC_ID || persistenceResult.value.synced) {
        const providerResult = document.connectProvider()
        if (providerResult.isErr()) {
          document.destroy()
          return err(providerResult.error)
        }
      } else {
        persistenceResult.value.on('synced', () => {
          document.connectProvider().match(
            () => undefined,
            (error) => {
              document.notifyError(error)
            },
          )
        })
      }
      return ok(document)
    },
  )

const minuteOf = (time: number | undefined) =>
  time === undefined ? undefined : Math.floor(time / 60_000)

const makeSyncDocument = (
  doc: Y.Doc,
  persistence: LocalPersistence,
  createProvider: () => WebsocketConnection,
  stopObservingMoveConflicts: () => void,
  now: () => number,
): SyncDocument => {
  let status: SyncState = 'unsynced'
  let syncedAt: number | undefined
  let localReady = persistence.synced
  let provider: WebsocketConnection | undefined
  let connectionStatus: 'connected' | 'connecting' | 'disconnected' =
    'disconnected'
  let isSynced = false
  let connectionFailureCount = 0
  let destroyed = false
  const listeners = new Set<
    (event: SyncDocumentEvent, error?: SyncClientError) => void
  >()

  const emit = (event: SyncDocumentEvent, error?: SyncClientError) => {
    for (const listener of listeners) listener(event, error)
  }

  const setStatus = (next: SyncState) => {
    if (status === next) return
    status = next
    if (next === 'synced') syncedAt = now()
    emit('status')
  }

  const refreshStatus = () => {
    if (!localReady) {
      setStatus('unsynced')
      return
    }
    if (connectionStatus === 'connecting') {
      setStatus(connectionFailureCount > 0 ? 'unsynced' : 'syncing')
      return
    }
    if (connectionStatus === 'connected') {
      setStatus(isSynced ? 'synced' : 'syncing')
      return
    }
    setStatus('unsynced')
  }

  persistence.on('synced', () => {
    localReady = true
    refreshStatus()
    // The status can stay the same, and subscribers still have to see the load.
    emit('status')
  })

  doc.on('update', () => {
    if (status !== 'synced') return
    const previousMinute = minuteOf(syncedAt)
    syncedAt = now()
    // Updates arrive on every keystroke, but the time is only shown to the minute.
    if (minuteOf(syncedAt) !== previousMinute) emit('status')
  })

  return {
    doc,
    persistence,
    get status() {
      return status
    },
    get syncedAt() {
      return syncedAt
    },
    get settled() {
      if (!localReady) return false
      if (status === 'synced') return true
      return (
        status === 'unsynced' &&
        (provider !== undefined || connectionFailureCount > 0)
      )
    },
    get connectionFailureCount() {
      return connectionFailureCount
    },
    reconnect() {
      if (destroyed) return
      if (provider) {
        if (provider.wsconnected || provider.wsconnecting) return
        // Calling y-websocket's connect() here would leave the pending retry
        // scheduled and start a second series of retries, so replace it.
        provider.destroy()
        provider = undefined
      }
      // Until the local copy is loaded, loading it connects.
      else if (!persistence.synced) return
      this.connectProvider().match(
        () => undefined,
        (error) => {
          this.notifyError(error)
        },
      )
    },
    connectProvider() {
      if (destroyed || provider) return ok(undefined)
      return Result.fromThrowable(createProvider, toSyncClientError)().andThen(
        (nextProvider) =>
          Result.fromThrowable(() => {
            provider = nextProvider
            connectionStatus = nextProvider.wsconnected
              ? 'connected'
              : nextProvider.wsconnecting
                ? 'connecting'
                : 'disconnected'
            isSynced = nextProvider.synced
            nextProvider.onStatus(({ status: next }) => {
              connectionStatus = next
              if (next === 'connected') emit('connected')
              refreshStatus()
            })
            nextProvider.onConnectionClose(() => {
              connectionStatus = 'disconnected'
              connectionFailureCount += 1
              refreshStatus()
              emit('connection-close')
            })
            nextProvider.onSync((synced) => {
              isSynced = synced
              refreshStatus()
            })
            refreshStatus()
          }, toSyncClientError)().mapErr((error) => {
            nextProvider.destroy()
            return error
          }),
      )
    },
    notifyError(error) {
      connectionFailureCount += 1
      emit('error', error)
    },
    destroy() {
      if (destroyed) return
      destroyed = true
      provider?.destroy()
      stopObservingMoveConflicts()
      doc.destroy()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
