import { useEffect, useRef, useState } from 'react'

import {
  type ArticlePublication,
  publicationDateTime,
  type PublicationFailure,
  publicationFailure,
} from '#article/article-publication'
import type { useArticlePublishRemote } from '#hooks/use-article-publish-remote'
import type { ArticlePulls } from '#hooks/use-article-pulls'
import {
  type ArticleFileResponse,
  ExportConflictError,
  startArticlePublication,
} from '#lib/article-export-api'

type Remote = ReturnType<typeof useArticlePublishRemote>

export function useArticlePublication({
  articleId,
  publication,
  destinationId,
  target,
  hasChanges,
  actionBusy,
  remote,
  articlePulls,
  compareRefreshed,
}: {
  articleId: string
  publication?: ArticlePublication | undefined
  destinationId?: string | undefined
  target?: { slug: string } | undefined
  hasChanges?: boolean | undefined
  actionBusy: boolean
  remote: Remote
  articlePulls: ArticlePulls
  compareRefreshed: (
    response: ArticleFileResponse,
  ) => Promise<{ hasChanges?: boolean | undefined }>
}) {
  const [pending, setPending] = useState(false)
  const [requestDate, setRequestDate] = useState<string>()
  const [requestFailureState, setRequestFailureState] = useState<
    | {
        destinationId: string
        pullNumber: number
        failure: PublicationFailure
      }
    | undefined
  >()
  const requestId = useRef(0)
  const requestInFlight = useRef(false)
  const reloadPulls = articlePulls.reload
  const publicationKey =
    publication === undefined
      ? undefined
      : `${publication.destination_id}:${String(publication.pull_number)}:${String(publication.started_at)}:${publication.status}:${publication.stage}`
  const initialPublicationKey = useRef(publicationKey)
  const refreshKey = useRef<string | undefined>(undefined)
  const initialPublishedRefreshKey = useRef<string | undefined>(undefined)
  const [refreshedPublicationKey, setRefreshedPublicationKey] = useState<
    string | undefined
  >()
  const refreshPending =
    publication?.status === 'published' &&
    publicationKey !== refreshedPublicationKey

  useEffect(() => {
    requestInFlight.current = false
    setPending(false)
    setRequestDate(undefined)
    setRequestFailureState(undefined)
  }, [publicationKey])

  useEffect(() => {
    if (publication === undefined || publicationKey === undefined) return
    const shouldRefresh =
      publication.status !== 'running' || publication.stage !== 'reflection'
    if (!shouldRefresh) return
    const key = publicationKey
    if (refreshKey.current === key) {
      if (
        initialPublishedRefreshKey.current === key &&
        (remote.status === 'ready' ||
          remote.status === 'failed' ||
          (remote.status === 'idle' && !remote.isInitialCheck))
      ) {
        initialPublishedRefreshKey.current = undefined
        setRefreshedPublicationKey(key)
      }
      return
    }
    refreshKey.current = key
    if (publication.status === 'published') reloadPulls()
    const isInitialPublication = initialPublicationKey.current === key
    if (
      isInitialPublication &&
      remote.isInitialCheck &&
      (remote.status === 'idle' || remote.status === 'checking')
    ) {
      if (publication.status === 'published')
        initialPublishedRefreshKey.current = key
      return
    }
    if (
      isInitialPublication &&
      publication.status === 'published' &&
      remote.isInitialCheck &&
      remote.status === 'failed'
    ) {
      setRefreshedPublicationKey(key)
      return
    }
    if (
      isInitialPublication &&
      publication.status === 'published' &&
      remote.status === 'ready' &&
      remote.response?.published?.path === publication.path
    ) {
      setRefreshedPublicationKey(key)
      return
    }
    void remote.refresh().then(() => {
      if (publication.status !== 'published') return
      if (refreshKey.current === key) setRefreshedPublicationKey(key)
    })
  }, [
    publicationKey,
    remote.isInitialCheck,
    remote.refresh,
    remote.response,
    remote.status,
    reloadPulls,
  ])

  async function start() {
    if (
      requestInFlight.current ||
      publication?.status === 'running' ||
      actionBusy ||
      remote.status !== 'ready' ||
      hasChanges !== false ||
      target === undefined ||
      destinationId === undefined ||
      remote.response?.pull_request?.state !== 'open' ||
      remote.response.sha === null
    ) {
      return
    }
    const currentRequestId = requestId.current + 1
    requestId.current = currentRequestId
    const sentDestinationId = destinationId
    const sentPullNumber = remote.response.pull_request.number
    const sentSha = remote.response.sha
    const sentSlug = target.slug
    const publishedAt = publicationDateTime(new Date())
    requestInFlight.current = true
    setPending(true)
    setRequestDate(publishedAt)
    setRequestFailureState(undefined)
    const result = await startArticlePublication(
      fetch,
      sentDestinationId,
      articleId,
      { slug: sentSlug, published_at: publishedAt, sha: sentSha },
    ).match(
      () => ({ ok: true as const }),
      (error) => ({ ok: false as const, error }),
    )
    if (requestId.current !== currentRequestId) return
    if (result.ok || result.error.status === 423) return
    requestInFlight.current = false
    setPending(false)
    setRequestDate(undefined)
    if (result.error instanceof ExportConflictError) {
      const refreshed = await remote.refresh()
      if (!refreshed.ok) {
        setRequestFailureState({
          destinationId: sentDestinationId,
          pullNumber: sentPullNumber,
          failure: publicationFailure('article_changed'),
        })
        return
      }
      const refreshedComparison = await compareRefreshed(refreshed.response)
      if (refreshedComparison.hasChanges === true) {
        setRequestFailureState({
          destinationId: sentDestinationId,
          pullNumber: sentPullNumber,
          failure: publicationFailure('article_changed'),
        })
      }
      return
    }
    if (result.error.status === 400) {
      setRequestFailureState(undefined)
      await remote.refresh()
      return
    }
    if (result.error.status === 0 || result.error.status >= 500) {
      setRequestFailureState({
        destinationId: sentDestinationId,
        pullNumber: sentPullNumber,
        failure: publicationFailure('git_hub_connection'),
      })
    }
  }

  const requestFailure =
    requestFailureState !== undefined &&
    requestFailureState.destinationId === destinationId &&
    requestFailureState.pullNumber === remote.response?.pull_request?.number
      ? requestFailureState.failure
      : undefined

  return {
    pending,
    requestDate,
    requestFailure,
    refreshPending,
    start,
  }
}
