import { useState } from 'react'

import { getArticlePublicationView } from '#article/article-publication'
import { readBody } from '#article/index'
import type { ArticleEditorIntegrationProps } from '#components/article-editor-view'
import { ArticleListView } from '#components/article-list-view'
import { useArticleBodySearch } from '#hooks/use-article-body-search'
import { useArticleCounts } from '#hooks/use-article-counts'
import type { ArticlePulls } from '#hooks/use-article-pulls'
import { useOnline } from '#hooks/use-online'
import type { ArticleSortOrder } from '#lib/select-articles'
import type { Article, SyncClientApi, SyncState } from '#lib/sync-client'
import type { DuplicateFailure } from '#lib/use-sync-client'
import { ArticleEditorPage } from '#pages/article-editor-page'
import { UnindexedArticlePage } from '#pages/unindexed-article-page'

export type ArticleWorkspaceProps = {
  articles: Article[]
  statuses: Record<string, SyncState>
  client?: SyncClientApi | undefined
  error?: string | undefined
  /** A failed list action, shown on the list only. */
  actionError?: string | undefined
  duplicatingIds: readonly string[]
  /** Shown on the list only, like `actionError`. */
  duplicateFailure: DuplicateFailure | undefined
  ready: boolean
  loadingArticle?: boolean | undefined
  requiresAuthentication: boolean
  onCreateArticle: () => Article | undefined
  onDuplicateArticle: (id: string) => void
  onTrashArticle: (id: string) => void
  onRestoreArticle: (id: string) => void
  onOpenArticle: (id: string | undefined) => void
  selectedArticleId: string | null
  readArticlePull: ArticlePulls['read']
} & ArticleEditorIntegrationProps

export function ArticleWorkspace({
  articles,
  statuses,
  client,
  error,
  actionError,
  duplicatingIds,
  duplicateFailure,
  ready,
  loadingArticle = false,
  requiresAuthentication,
  onCreateArticle,
  onDuplicateArticle,
  onTrashArticle,
  onRestoreArticle,
  onOpenArticle,
  selectedArticleId,
  editorExtensions,
  articleNotice,
  fileSync,
  publish,
  articleInfo,
  onViewChange,
  readArticlePull,
  sourcesPanel,
}: ArticleWorkspaceProps) {
  // Lives here because the list unmounts while an article is open.
  const [searchQuery, setSearchQuery] = useState('')
  const [sortOrder, setSortOrder] = useState<ArticleSortOrder>('edited')
  const online = useOnline()
  const counts = useArticleCounts(
    articles,
    online &&
      selectedArticleId === null &&
      articles.some(({ trashedAt }) => trashedAt === undefined),
  )
  const selectArticle = (id: string | undefined) => {
    onOpenArticle(id)
  }
  const article = articles.find(({ id }) => id === selectedArticleId)
  const editorShown = article !== undefined && client !== undefined
  const serverQuery = searchQuery.trim()
  // Dropping the query while an article is open makes the return to the list search again.
  // shortcut: right after reconnecting, the search can run before offline edits reach the server, search again once they are synced if writers miss matches.
  const bodySearch = useArticleBodySearch(
    editorShown || !online || serverQuery === '' ? undefined : serverQuery,
    articles.flatMap(({ id, trashedAt }) =>
      trashedAt === undefined ? [id] : [],
    ),
  )

  if (article && client) {
    const publicationView = getArticlePublicationView(
      article.publication,
      article.exportDestinationId,
      readArticlePull(article.exportDestinationId, article.id),
    )
    return (
      <ArticleEditorPage
        key={article.id}
        article={article}
        published={publicationView.published}
        slugLocked={publicationView.slugLocked}
        publicationStatus={publicationView.status}
        publicationFailure={publicationView.failure}
        client={client}
        editorExtensions={editorExtensions}
        error={error}
        articleNotice={articleNotice}
        fileSync={fileSync}
        publish={publish}
        articleInfo={articleInfo}
        onLoginAgain={() => {
          window.location.reload()
        }}
        onBack={() => {
          selectArticle(undefined)
        }}
        onViewChange={onViewChange}
        requiresAuthentication={requiresAuthentication}
        sourcesPanel={sourcesPanel}
        syncStatus={statuses[article.id] ?? client.getStatus(article.id)}
        syncedAt={client.getSyncedAt(article.id)}
      />
    )
  }

  if (loadingArticle && selectedArticleId !== null && client) {
    return (
      <UnindexedArticlePage
        key={selectedArticleId}
        articleId={selectedArticleId}
        client={client}
        error={error}
        onBack={() => {
          selectArticle(undefined)
        }}
        onLoginAgain={() => {
          window.location.reload()
        }}
        requiresAuthentication={requiresAuthentication}
        sourcesPanel={sourcesPanel}
      />
    )
  }

  return (
    <ArticleListView
      articles={articles}
      loading={loadingArticle}
      canCreate={ready && client !== undefined}
      error={actionError ?? error}
      duplicatingIds={duplicatingIds}
      duplicateFailure={duplicateFailure}
      onCreateArticle={() => {
        const createdArticle = onCreateArticle()
        if (createdArticle) selectArticle(createdArticle.id)
      }}
      onLoginAgain={() => {
        window.location.reload()
      }}
      onDuplicateArticle={onDuplicateArticle}
      onOpenArticle={selectArticle}
      onRestoreArticle={onRestoreArticle}
      onTrashArticle={onTrashArticle}
      onSearchQueryChange={setSearchQuery}
      onRetryBodySearch={bodySearch.retry}
      bodySearch={bodySearch.search}
      onSortOrderChange={setSortOrder}
      offline={!online}
      isArticleOnDevice={(id) => client?.hasContent(id) ?? false}
      readArticleBody={(id) =>
        client?.openDocument(id).map(readBody).unwrapOr('') ?? ''
      }
      readArticlePull={readArticlePull}
      // A document open in this tab is newer than the server's counts.
      readArticleSummary={(id, slugLocked) =>
        client?.getArticleSummary(id, slugLocked) ??
        (online ? counts.read(id, slugLocked) : undefined)
      }
      onReloadCounts={counts.failed ? counts.reload : undefined}
      requiresAuthentication={requiresAuthentication}
      searchQuery={searchQuery}
      sortOrder={sortOrder}
      statuses={statuses}
    />
  )
}
