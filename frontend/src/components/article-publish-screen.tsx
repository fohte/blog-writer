import { useEffect } from 'react'

import type { ArticlePublishContext } from '#components/article-editor-types'
import { ArticlePublishContainer } from '#components/article-publish-container'
import { ArticlePublishPage } from '#components/article-publish-page'
import type { ArticlePulls } from '#hooks/use-article-pulls'
import type { ExportDestination } from '#lib/article-export-api'
import type { Article, SyncClientApi } from '#lib/sync-client'

type ArticlePublishScreenProps = {
  context: ArticlePublishContext
  article?: Article | undefined
  articlePulls: ArticlePulls
  client?: SyncClientApi | undefined
  destinations?: ExportDestination[] | undefined
  destinationError?: string | undefined
  onRetryDestinations: () => void
}

export function ArticlePublishScreen({
  context,
  article,
  articlePulls,
  client,
  destinations,
  destinationError,
  onRetryDestinations,
}: ArticlePublishScreenProps) {
  const { reload } = articlePulls
  useEffect(reload, [reload])

  const canPublish =
    article !== undefined &&
    client !== undefined &&
    destinations !== undefined &&
    destinations.length > 0

  return (
    <ArticlePublishPage
      articleTitle={article?.title ?? ''}
      destinationError={destinationError !== undefined}
      mobile={context.isMobile}
      onBack={context.onBack}
      onRetryDestinations={onRetryDestinations}
      syncStatus={context.syncStatus}
    >
      {canPublish ? (
        <ArticlePublishContainer
          article={article}
          articlePulls={articlePulls}
          client={client}
          destinations={destinations}
          doc={context.doc}
        />
      ) : null}
    </ArticlePublishPage>
  )
}
