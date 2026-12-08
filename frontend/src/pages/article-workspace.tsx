import { useState } from 'react'

import { readBody } from '#article/index'
import type { ArticleEditorIntegrationProps } from '#components/article-editor-view'
import type { ArticleExportSection } from '#components/article-export-screen'
import { ArticleListView } from '#components/article-list-view'
import type { ArticlePulls } from '#hooks/use-article-pulls'
import { useOnline } from '#hooks/use-online'
import type { ArticleSortOrder } from '#lib/select-articles'
import type { Article, SyncClientApi, SyncState } from '#lib/sync-client'
import { ArticleEditorPage } from '#pages/article-editor-page'

export type ArticleWorkspaceProps = {
  articles: Article[]
  statuses: Record<string, SyncState>
  client?: SyncClientApi | undefined
  error?: string | undefined
  ready: boolean
  requiresAuthentication: boolean
  onCreateArticle: () => Article | undefined
  onDuplicateArticle: (id: string) => void
  onTrashArticle: (id: string) => void
  onRestoreArticle: (id: string) => void
  onOpenSettings: () => void
  onOpenArticle?: ((id: string | undefined) => void) | undefined
  selectedArticleId?: string | null | undefined
  exportActive?: boolean | undefined
  exportSection?: ArticleExportSection | undefined
  onOpenExport?: ((section?: ArticleExportSection) => void) | undefined
  onCloseExport?: (() => void) | undefined
  readArticlePull: ArticlePulls['read']
} & ArticleEditorIntegrationProps

export function ArticleWorkspace({
  articles,
  statuses,
  client,
  error,
  ready,
  requiresAuthentication,
  onCreateArticle,
  onDuplicateArticle,
  onTrashArticle,
  onRestoreArticle,
  onOpenSettings,
  onOpenArticle,
  selectedArticleId: controlledArticleId,
  exportActive,
  exportSection,
  onOpenExport,
  onCloseExport,
  bodyAccessory,
  onRequest,
  editorExtensions,
  articleNotice,
  exportScreen,
  onViewChange,
  outlineRenderer,
  premisePanel,
  readArticlePull,
  sourcesPanel,
}: ArticleWorkspaceProps) {
  const [localArticleId, setLocalArticleId] = useState<string>()
  // Lives here because the list unmounts while an article is open.
  const [searchQuery, setSearchQuery] = useState('')
  const [sortOrder, setSortOrder] = useState<ArticleSortOrder>('edited')
  const online = useOnline()
  const selectedArticleId =
    controlledArticleId === undefined ? localArticleId : controlledArticleId
  const selectArticle = (id: string | undefined) => {
    if (onOpenArticle) {
      onOpenArticle(id)
    } else {
      setLocalArticleId(id)
    }
  }
  const article = articles.find(({ id }) => id === selectedArticleId)

  if (article && client) {
    return (
      <ArticleEditorPage
        key={article.id}
        article={article}
        bodyAccessory={bodyAccessory}
        onRequest={onRequest}
        client={client}
        editorExtensions={editorExtensions}
        error={error}
        articleNotice={articleNotice}
        exportScreen={exportScreen}
        exportActive={exportActive}
        exportSection={exportSection}
        onOpenExport={onOpenExport}
        onCloseExport={onCloseExport}
        onLoginAgain={() => {
          window.location.reload()
        }}
        onBack={() => {
          selectArticle(undefined)
        }}
        onOpenSettings={onOpenSettings}
        onViewChange={onViewChange}
        outlineRenderer={outlineRenderer}
        premisePanel={premisePanel}
        requiresAuthentication={requiresAuthentication}
        sourcesPanel={sourcesPanel}
        syncStatus={statuses[article.id] ?? client.getStatus(article.id)}
        syncedAt={client.getSyncedAt(article.id)}
      />
    )
  }

  return (
    <ArticleListView
      articles={articles}
      canCreate={ready && client !== undefined}
      error={error}
      onCreateArticle={() => {
        const createdArticle = onCreateArticle()
        if (createdArticle) selectArticle(createdArticle.id)
      }}
      onLoginAgain={() => {
        window.location.reload()
      }}
      onDuplicateArticle={onDuplicateArticle}
      onOpenArticle={selectArticle}
      onOpenSettings={onOpenSettings}
      onRestoreArticle={onRestoreArticle}
      onTrashArticle={onTrashArticle}
      onSearchQueryChange={setSearchQuery}
      onSortOrderChange={setSortOrder}
      offline={!online}
      readArticleBody={(id) =>
        client?.openDocument(id).map(readBody).unwrapOr('') ?? ''
      }
      readArticlePull={readArticlePull}
      readArticleSummary={(id) => client?.getArticleSummary(id)}
      requiresAuthentication={requiresAuthentication}
      searchQuery={searchQuery}
      sortOrder={sortOrder}
      statuses={statuses}
    />
  )
}
