import { useEffect } from 'react'

import type { SyncClientApi } from '#lib/sync-client'

export function useRecordSharedArticle({
  articleId,
  client,
  content,
  destinationId,
  isMatching,
  pullRequestUrl,
}: {
  articleId: string
  client: SyncClientApi
  content: string | null | undefined
  destinationId: string | undefined
  isMatching: boolean
  pullRequestUrl: string | null
}) {
  useEffect(() => {
    if (!isMatching || destinationId === undefined || content == null) return
    client
      .recordSharedArticle(articleId, destinationId, pullRequestUrl, content)
      .match(
        () => undefined,
        () => undefined,
      )
  }, [articleId, client, content, destinationId, isMatching, pullRequestUrl])
}
