import type { Result, ResultAsync } from 'neverthrow'
import type * as Y from 'yjs'

import type { ArticlePublication } from '#article/article-publication'
import type { ArticleFileSyncStatus } from '#lib/file-sync-api'
import type { SyncState } from '#lib/sync-client'
import type { SyncClientError } from '#lib/sync-client-errors'

export type Article = {
  id: string
  createdAt: number
  /** Unset until the article is first edited. */
  updatedAt?: number
  /** Unset unless the article is in the trash. */
  trashedAt?: number
  title: string
  syncFilePath?: string
  syncFileHash?: string
  syncFileStatus?: ArticleFileSyncStatus
  exportDestinationId?: string
  exportSlug?: string
  exportFrontmatter?: string
  publication?: ArticlePublication
}

export type TrashedArticle = Article & { trashedAt: number }

export type ArticleSummary = {
  memoCount: number
  bodyIsEmpty: boolean
  proposalCount: number
}

export type ArticleExportSettings = {
  exportDestinationId?: string | undefined
  exportSlug?: string | undefined
  exportFrontmatter?: string | undefined
}

export interface SyncClientApi {
  start(): ResultAsync<void, SyncClientError>
  getArticleIndexState(): 'loading' | 'local' | 'synced'
  openDocument(docId: string): Result<Y.Doc, SyncClientError>
  createArticle(): Result<Article, SyncClientError>
  duplicateArticle(id: string): ResultAsync<Article, SyncClientError>
  trashArticle(id: string): Result<void, SyncClientError>
  restoreArticle(id: string): Result<void, SyncClientError>
  updateArticleTitle(id: string, title: string): Result<void, SyncClientError>
  updateArticleExportSettings(
    id: string,
    settings: ArticleExportSettings,
  ): Result<void, SyncClientError>
  recordSharedArticle(
    id: string,
    destinationId: string,
    pullRequestUrl: string | null,
    content: string,
  ): Result<void, SyncClientError>
  listArticles(): Article[]
  getStatus(docId: string): SyncState | undefined
  getSyncedAt(docId: string): number | undefined
  /** False while showing the article would show a blank one in its place. */
  hasContent(docId: string): boolean
  /** True while an opened document still lacks what this device stores for it. */
  isLoadingLocalCopy(docId: string): boolean
  reconnect(docId: string): void
  getConnectionFailureCount(docId: string): number
  /**
   * Counts from the article as open in this tab. With `offline`, an article
   * that is not open is counted from its copy on this device, without connecting.
   * Undefined while there is no content to count.
   */
  getArticleSummary(
    id: string,
    slugLocked?: boolean,
    offline?: boolean,
  ): ArticleSummary | undefined
  /**
   * Reads without connecting. Empty until a copy has been read, and the previous
   * body while a changed copy is read again.
   */
  readArticleBody(id: string): string
  getError(): SyncClientError | undefined
  requiresAuthentication(): boolean
  subscribe(listener: () => void): () => void
  destroy(): void
}
