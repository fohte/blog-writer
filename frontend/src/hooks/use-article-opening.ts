import {
  useCallback,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react'

import type { ArticleOpeningState } from '#components/article-opening'
import { useOnline } from '#hooks/use-online'
import type { SyncClientApi } from '#lib/sync-client'

export function useClientValue<T>(client: SyncClientApi, read: () => T): T {
  const subscribe = useCallback(
    (onChange: () => void) => client.subscribe(onChange),
    [client],
  )
  return useSyncExternalStore(subscribe, read)
}

/** Once true it stays true, so that a body being read is not taken away. */
export function useArticleContent(client: SyncClientApi, articleId: string) {
  const present = useClientValue(client, () => client.hasContent(articleId))
  const [shownId, setShownId] = useState<string>()
  if (present && shownId !== articleId) setShownId(articleId)
  return present || shownId === articleId
}

/**
 * While `missing`, reconnects `docId` right away, and again each time the device
 * comes back online. `docId` is the document whose connection brings what is
 * missing: the article, or the index.
 */
export function useArticleOpening(
  client: SyncClientApi,
  docId: string,
  missing: boolean,
): { state: ArticleOpeningState; onRetry: () => void } {
  const online = useOnline()
  const failures = useClientValue(client, () =>
    client.getConnectionFailureCount(docId),
  )
  // Only failures after the latest attempt count, not older ones.
  const [failuresBefore, setFailuresBefore] = useState<number>()

  const attempt = useCallback(() => {
    setFailuresBefore(client.getConnectionFailureCount(docId))
    client.reconnect(docId)
  }, [client, docId])

  // Before paint, so that an earlier failure never shows up for a frame.
  useLayoutEffect(() => {
    if (missing && online) attempt()
  }, [attempt, missing, online])

  const failed = failuresBefore !== undefined && failures > failuresBefore
  return {
    state: !online ? 'offline' : failed ? 'failed' : 'loading',
    onRetry: attempt,
  }
}
