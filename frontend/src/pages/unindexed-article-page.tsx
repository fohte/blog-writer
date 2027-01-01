import {
  type ArticleEditorIntegrationProps,
  ArticleEditorView,
} from '#components/article-editor-view'
import { useArticleOpening, useClientValue } from '#hooks/use-article-opening'
import type { SyncClientApi } from '#lib/sync-client'
import { ARTICLE_INDEX_DOC_ID } from '#lib/sync-client-document'

type UnindexedArticlePageProps = {
  articleId: string
  client: SyncClientApi
  onBack: () => void
  error?: string | undefined
  requiresAuthentication: boolean
  onLoginAgain: () => void
  sourcesPanel?: ArticleEditorIntegrationProps['sourcesPanel']
}

/** The article screen for an article this device's index does not list yet. */
export function UnindexedArticlePage({
  articleId,
  client,
  onBack,
  error,
  requiresAuthentication,
  onLoginAgain,
  sourcesPanel,
}: UnindexedArticlePageProps) {
  const opening = useArticleOpening(client, ARTICLE_INDEX_DOC_ID, true)
  // The local index may still list it, so nothing is known before it loads.
  const indexLoading = useClientValue(
    client,
    () => client.getArticleIndexState() === 'loading',
  )

  return (
    <ArticleEditorView
      articleId={articleId}
      title=""
      opening={indexLoading ? { ...opening, state: 'loading' } : opening}
      onBack={onBack}
      onTitleChange={() => false}
      onSlugChange={() => false}
      syncError={error}
      requiresAuthentication={requiresAuthentication}
      onLoginAgain={onLoginAgain}
      sourcesPanel={sourcesPanel}
    />
  )
}
