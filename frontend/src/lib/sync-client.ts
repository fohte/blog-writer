import { err, errAsync, ok, okAsync, Result, ResultAsync } from 'neverthrow'
import { v7 } from 'uuid'
import * as Y from 'yjs'

import { readBody } from '#article/body'
import { DEFAULT_ARTICLE_TITLE } from '#article/constants'
import { AUTOMATIC_TRANSACTION_ORIGIN } from '#article/yjs-internals'
import { listIndexedArticles } from '#lib/sync-client-article-index'
import {
  ARTICLE_INDEX_DOC_ID,
  buildSyncDocument,
  createLocalPersistence,
  createWebsocketConnection,
  type LocalPersistence,
  type SyncDocument,
  type WebsocketConnection,
} from '#lib/sync-client-document'
import { notReadyToCopy, prepareArticleCopy } from '#lib/sync-client-duplicate'
import { SyncClientError, toSyncClientError } from '#lib/sync-client-errors'
import {
  isAvailableLocally,
  markUnsent,
  mayBeUnsent,
} from '#lib/sync-client-local-article'
import type { BeginSaveCheck } from '#lib/sync-client-save-check'
import {
  lastSharedArticleOrigin,
  recordSharedArticle as recordSharedArticleInDocument,
} from '#lib/sync-client-shared-article'
import {
  listStoredDocumentIds,
  readStoredUpdates,
} from '#lib/sync-client-storage'
import { createStoredCopyReader } from '#lib/sync-client-stored-copies'
import { summarizeArticle } from '#lib/sync-client-summary'
import type {
  Article,
  ArticleExportSettings,
  SyncClientApi,
} from '#lib/sync-client-types'

const EDIT_TIME_RESOLUTION_MS = 60_000

export type SyncState = 'saved' | 'unsynced' | 'syncing' | 'synced'
type AccessCheckResult = 'redirected' | 'reachable' | 'unreachable'

export type {
  Article,
  ArticleSummary,
  SyncClientApi,
  TrashedArticle,
} from '#lib/sync-client-types'

export type SyncClientOptions = {
  createDoc: () => Y.Doc
  createPersistence: (docId: string, doc: Y.Doc) => LocalPersistence
  createWebsocketProvider: (
    url: string,
    docId: string,
    doc: Y.Doc,
    beginSaveCheck?: BeginSaveCheck,
  ) => WebsocketConnection
  createArticleId: () => string
  now: () => number
  checkAccessRedirect?: () => Promise<AccessCheckResult>
  listStoredDocumentIds?: typeof listStoredDocumentIds
  readStoredUpdates?: typeof readStoredUpdates
}

const defaultOptions: SyncClientOptions = {
  createDoc: () => new Y.Doc(),
  createPersistence: createLocalPersistence,
  createWebsocketProvider: createWebsocketConnection,
  createArticleId: v7,
  now: Date.now,
}

const checkAccessRedirect = () => {
  const pageUrl =
    typeof window === 'undefined' ? 'http://localhost/' : window.location.href
  return ResultAsync.fromPromise(
    fetch(new URL('/', pageUrl), { cache: 'no-store', redirect: 'manual' }),
    toSyncClientError,
  ).match(
    (response) =>
      response.type === 'opaqueredirect' ? 'redirected' : 'reachable',
    () => 'unreachable',
  )
}

class SyncClient implements SyncClientApi {
  private readonly documents = new Map<string, SyncDocument>()
  private readonly documentInitializationErrors = new Map<
    string,
    SyncClientError
  >()
  private readonly listeners = new Set<() => void>()
  private started = false
  private destroyed = false
  private syncError: SyncClientError | undefined
  private accessRequired = false
  private connectionEpoch = 0
  private authenticationCheckEpoch: number | undefined
  /** The databases found at startup. Undefined if they could not be listed. */
  private storedIds: ReadonlySet<string> | undefined
  private readonly readStoredCopy: ReturnType<typeof createStoredCopyReader>

  private constructor(
    private readonly options: SyncClientOptions,
    private readonly index: SyncDocument,
  ) {
    this.readStoredCopy = createStoredCopyReader(
      options.readStoredUpdates ?? readStoredUpdates,
      (id) =>
        index.doc.getMap<Y.Map<unknown>>('articles').get(id)?.get('updatedAt'),
      () => {
        this.emitChange()
      },
    )
    this.documents.set(ARTICLE_INDEX_DOC_ID, index)
    this.subscribeToDocument(index)
    this.index.doc.on('update', () => {
      this.emitChange()
      this.sendUnsentArticles()
    })
  }

  static create(options: SyncClientOptions) {
    return buildSyncDocument(options, ARTICLE_INDEX_DOC_ID).andThen((index) =>
      Result.fromThrowable(
        () => new SyncClient(options, index),
        toSyncClientError,
      )(),
    )
  }

  start() {
    const list = this.options.listStoredDocumentIds ?? listStoredDocumentIds
    return list()
      .map((ids): ReadonlySet<string> | undefined => new Set(ids))
      .orElse(() => okAsync(undefined))
      .andThen((storedIds) => {
        if (this.destroyed) return err(this.destroyedError())
        this.storedIds = storedIds
        this.started = true
        const result = this.openUnsentArticles()
        if (result.isErr()) this.syncError = result.error
        this.emitChange()
        return result
      })
  }

  getArticleIndexState() {
    if (!this.index.persistence.synced) return 'loading'
    return this.index.status === 'synced' ? 'synced' : 'local'
  }

  openDocument(docId: string) {
    if (this.destroyed) return err(this.destroyedError())

    const existing = this.documents.get(docId)
    if (existing) return ok(existing.doc)
    const initializationError = this.documentInitializationErrors.get(docId)
    if (initializationError) return err(initializationError)

    const buildResult = buildSyncDocument(this.options, docId)
    if (buildResult.isErr()) {
      this.documentInitializationErrors.set(docId, buildResult.error)
      this.syncError = buildResult.error
      return err(buildResult.error)
    }

    return buildResult.andThen((document) =>
      Result.fromThrowable(() => {
        this.subscribeToDocument(document)
        this.observeArticleEdits(docId, document.doc)
        this.documents.set(docId, document)
        this.emitChange()
        return document.doc
      }, toSyncClientError)(),
    )
  }

  createArticle() {
    return this.addArticle(DEFAULT_ARTICLE_TITLE)
  }

  duplicateArticle(id: string) {
    const article = this.listArticles().find((candidate) => candidate.id === id)
    if (!article) return errAsync(notReadyToCopy(id))
    const opened = this.openDocument(id)
    if (opened.isErr()) return errAsync(opened.error)
    const source = this.documents.get(id)
    if (!source) return errAsync(this.destroyedError())
    return prepareArticleCopy(id, source).andThen((copyContent) =>
      this.addArticle(`${article.title} のコピー`, copyContent),
    )
  }

  trashArticle(id: string) {
    return this.updateEntry(id, (entry) => {
      entry.set('trashedAt', this.options.now())
    })
  }

  restoreArticle(id: string) {
    return this.updateEntry(id, (entry) => {
      entry.delete('trashedAt')
    })
  }

  updateArticleTitle(id: string, title: string) {
    return this.updateEntry(id, (entry) => {
      entry.set('title', title)
      this.markEdited(entry)
    })
  }

  updateArticleExportSettings(id: string, settings: ArticleExportSettings) {
    return this.updateEntry(id, (entry) => {
      for (const [key, value] of Object.entries(settings)) {
        if (value === undefined) entry.delete(key)
        else entry.set(key, value)
      }
    })
  }

  recordSharedArticle(
    id: string,
    destinationId: string,
    pullRequestUrl: string | null,
    content: string,
  ) {
    return this.openDocument(id)
      .andThen((doc) =>
        recordSharedArticleInDocument(
          doc,
          destinationId,
          pullRequestUrl,
          content,
        ),
      )
      .mapErr((error) => {
        this.syncError = error
        this.emitChange()
        return error
      })
  }

  listArticles(): Article[] {
    return listIndexedArticles(this.index.doc, this.options.now())
  }

  getStatus(docId: string) {
    return this.documents.get(docId)?.status
  }

  getSyncedAt(docId: string) {
    return this.documents.get(docId)?.syncedAt
  }

  hasContent(docId: string) {
    return isAvailableLocally(docId, this.getSyncedAt(docId))
  }

  isLoadingLocalCopy(docId: string) {
    return this.documents.get(docId)?.persistence.synced === false
  }

  reconnect(docId: string) {
    this.documents.get(docId)?.reconnect()
  }

  getConnectionFailureCount(docId: string) {
    return this.documents.get(docId)?.connectionFailureCount ?? 0
  }

  getArticleSummary(id: string, slugLocked = false, offline = false) {
    const doc = this.countableDoc(id, offline)
    if (!doc) return undefined
    const entry = this.index.doc.getMap<Y.Map<unknown>>('articles').get(id)
    return summarizeArticle(doc, entry, slugLocked)
  }

  readArticleBody(id: string) {
    const doc = this.documents.get(id)?.doc ?? this.readStoredCopy(id)
    return doc ? readBody(doc) : ''
  }

  /** Undefined unless all of the content is at hand, because counting it would otherwise miss some. */
  private countableDoc(id: string, offline: boolean) {
    const document = this.documents.get(id)
    if (!document) return offline ? this.readStoredCopy(id) : undefined
    // Offline, nothing arrives beyond the local copy.
    const complete = offline ? document.persistence.synced : document.settled
    return complete && this.hasContent(id) ? document.doc : undefined
  }

  getError() {
    return this.syncError
  }

  requiresAuthentication() {
    return this.accessRequired
  }

  subscribe(listener: () => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  destroy() {
    if (this.destroyed) return
    this.destroyed = true
    for (const document of this.documents.values()) {
      document.destroy()
    }
    this.documents.clear()
    this.documentInitializationErrors.clear()
    this.listeners.clear()
  }

  private emitChange() {
    for (const listener of this.listeners) listener()
  }

  private addArticle(title: string, initialize?: (doc: Y.Doc) => void) {
    return Result.fromThrowable(
      () => ({
        id: this.options.createArticleId(),
        createdAt: this.options.now(),
        title,
      }),
      toSyncClientError,
    )().andThen((article) =>
      this.openDocument(article.id).andThen((doc) =>
        Result.fromThrowable(() => {
          initialize?.(doc)
          // A new article can be empty, and a copy is not a local transaction.
          markUnsent(article.id)
          const entry = new Y.Map<unknown>()
          entry.set('createdAt', article.createdAt)
          entry.set('title', article.title)
          this.index.doc
            .getMap<Y.Map<unknown>>('articles')
            .set(article.id, entry)
          this.emitChange()
          return article
        }, toSyncClientError)(),
      ),
    )
  }

  private updateEntry(id: string, update: (entry: Y.Map<unknown>) => void) {
    const entry = this.index.doc.getMap<Y.Map<unknown>>('articles').get(id)
    if (!entry)
      return err(new SyncClientError('Article not found', new Error(id)))
    return Result.fromThrowable(() => {
      update(entry)
    }, toSyncClientError)()
  }

  private observeArticleEdits(id: string, doc: Y.Doc) {
    doc.on('update', (_update, _origin, _doc, transaction) => {
      if (
        !transaction.local ||
        transaction.origin === lastSharedArticleOrigin ||
        transaction.origin === AUTOMATIC_TRANSACTION_ORIGIN
      )
        return
      const entry = this.index.doc.getMap<Y.Map<unknown>>('articles').get(id)
      if (entry) this.markEdited(entry)
    })
  }

  private markEdited(entry: Y.Map<unknown>) {
    const now = this.options.now()
    const previous = entry.get('updatedAt')
    // Every keystroke is an update, and each write here grows the synced index.
    if (
      typeof previous === 'number' &&
      now - previous < EDIT_TIME_RESOLUTION_MS
    )
      return
    entry.set('updatedAt', now)
  }

  private subscribeToDocument(document: SyncDocument) {
    document.subscribe((event, error) => {
      if (event === 'error') {
        this.syncError = error
        this.emitChange()
        return
      }

      if (event === 'connection-close') {
        this.emitChange()
        this.checkAuthentication()
        return
      }

      if (event === 'connected') {
        this.connectionEpoch += 1
        this.accessRequired = false
        // Another tab can close with edits unsent without changing the index.
        if (document === this.index) this.sendUnsentArticles()
      }

      this.emitChange()
    })
  }

  private checkAuthentication() {
    if (this.authenticationCheckEpoch === this.connectionEpoch) return
    const currentEpoch = this.connectionEpoch
    const check = this.options.checkAccessRedirect ?? checkAccessRedirect
    this.authenticationCheckEpoch = currentEpoch
    void ResultAsync.fromPromise(
      Promise.resolve().then(check),
      toSyncClientError,
    )
      .match(
        (result) => {
          if (this.destroyed || currentEpoch !== this.connectionEpoch) return
          this.accessRequired = result === 'redirected'
          this.emitChange()
        },
        () => undefined,
      )
      .finally(() => {
        if (this.authenticationCheckEpoch === currentEpoch) {
          this.authenticationCheckEpoch = undefined
        }
      })
  }

  private sendUnsentArticles() {
    if (!this.started || this.destroyed) return
    const result = this.openUnsentArticles()
    if (result.isErr()) this.syncError = result.error
    this.emitChange()
  }

  /** Opening an article connects it, which sends what the server lacks. */
  private openUnsentArticles() {
    let firstError: SyncClientError | undefined
    for (const article of this.listArticles()) {
      if (!mayBeUnsent(article.id, this.storedIds)) continue
      const result = this.openDocument(article.id)
      if (result.isErr() && firstError === undefined) firstError = result.error
    }
    return firstError === undefined ? ok(undefined) : err(firstError)
  }

  private destroyedError() {
    return new SyncClientError(
      'The sync client has been destroyed',
      new Error('The sync client has been destroyed'),
    )
  }
}

export const createSyncClient = (
  options: SyncClientOptions = defaultOptions,
): Result<SyncClientApi, SyncClientError> => SyncClient.create(options)
