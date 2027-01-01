import { useCallback, useEffect, useRef, useState } from 'react'

import {
  type ArticlePublication,
  publicationDateTime,
  type PublicationFailure,
  publicationFailure,
} from '#article/article-publication'
import type { ArticlePublishStartRejection } from '#components/article-publish-start-rejection'
import type { useArticlePublishRemote } from '#hooks/use-article-publish-remote'
import type { ArticlePulls } from '#hooks/use-article-pulls'
import {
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
}: {
  articleId: string
  publication?: ArticlePublication | undefined
  destinationId?: string | undefined
  target?: { slug: string } | undefined
  hasChanges?: boolean | undefined
  actionBusy: boolean
  remote: Remote
  articlePulls: ArticlePulls
}) {
  const [pending, setPending] = useState(false)
  const [requestSlug, setRequestSlug] = useState<string>()
  const [requestFailureState, setRequestFailureState] = useState<
    | {
        destinationId: string
        pullNumber: number
        failure: PublicationFailure
      }
    | undefined
  >()
  const [rejectedRequestState, setRejectedRequestState] = useState<
    | (ArticlePublishStartRejection & {
        destinationId: string
        pullNumber: number
        path: string | null
        sha: string
      })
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
  const [refreshedPublicationKey, setRefreshedPublicationKey] = useState<
    string | undefined
  >()
  const publicationChangedAfterOpen =
    publicationKey !== initialPublicationKey.current
  const refreshPending =
    publication?.status === 'published' &&
    publicationChangedAfterOpen &&
    publicationKey !== refreshedPublicationKey

  const finishRequest = useCallback(() => {
    requestInFlight.current = false
    setPending(false)
    setRequestSlug(undefined)
  }, [])

  useEffect(() => {
    requestId.current += 1
    finishRequest()
    setRequestFailureState(undefined)
    setRejectedRequestState(undefined)
  }, [finishRequest, publicationKey])

  useEffect(() => {
    if (rejectedRequestState === undefined) return
    const response = remote.response
    const pull = response?.pull_request
    if (
      response === undefined ||
      rejectedRequestState.destinationId !== destinationId ||
      pull?.state !== 'open' ||
      rejectedRequestState.pullNumber !== pull.number ||
      rejectedRequestState.path !== response.path ||
      rejectedRequestState.sha !== response.sha
    ) {
      setRejectedRequestState(undefined)
    }
  }, [
    destinationId,
    remote.response?.path,
    remote.response?.pull_request?.number,
    remote.response?.pull_request?.state,
    remote.response?.sha,
    rejectedRequestState,
  ])

  useEffect(() => {
    if (
      publication === undefined ||
      publicationKey === undefined ||
      publicationKey === initialPublicationKey.current
    ) {
      return
    }
    const shouldRefresh =
      publication.status !== 'running' || publication.stage !== 'reflection'
    if (!shouldRefresh) return
    const key = publicationKey
    if (refreshKey.current === key) return
    refreshKey.current = key
    if (publication.status === 'published') reloadPulls()
    void remote.refresh().then(() => {
      if (publication.status !== 'published') return
      if (refreshKey.current === key) setRefreshedPublicationKey(key)
    })
  }, [publicationKey, remote.refresh, reloadPulls])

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
    const sentPath = remote.response.path
    const sentSha = remote.response.sha
    const sentSlug = target.slug
    const publishedAt = publicationDateTime(new Date())
    requestInFlight.current = true
    setPending(true)
    setRequestSlug(target.slug)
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
    if (result.error instanceof ExportConflictError) {
      await remote.refresh()
      if (requestId.current === currentRequestId) {
        setRequestFailureState({
          destinationId: sentDestinationId,
          pullNumber: sentPullNumber,
          failure: publicationFailure('article_changed'),
        })
        finishRequest()
      }
      return
    }
    if (result.error.status === 400) {
      setRequestFailureState(undefined)
      const refreshed = await remote.refresh()
      if (requestId.current === currentRequestId) {
        const prefix = '公開を開始できませんでした: '
        const message = result.error.message.startsWith(prefix)
          ? result.error.message.slice(prefix.length)
          : result.error.message
        const rejection: ArticlePublishStartRejection =
          message === 'The requested article path already contains another file'
            ? { kind: 'article_path_exists' }
            : { kind: 'invalid_request', message }
        if (
          !refreshed.ok ||
          (refreshed.response.path === sentPath &&
            refreshed.response.sha === sentSha &&
            refreshed.response.pull_request?.state === 'open' &&
            refreshed.response.pull_request.number === sentPullNumber)
        ) {
          setRejectedRequestState({
            ...rejection,
            destinationId: sentDestinationId,
            pullNumber: sentPullNumber,
            path: sentPath,
            sha: sentSha,
          })
        }
        finishRequest()
      }
      return
    }
    finishRequest()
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
    remote.response?.pull_request?.state === 'open' &&
    requestFailureState.pullNumber === remote.response.pull_request.number
      ? requestFailureState.failure
      : undefined
  const requestRejection =
    rejectedRequestState !== undefined &&
    rejectedRequestState.destinationId === destinationId &&
    remote.response?.pull_request?.state === 'open' &&
    rejectedRequestState.pullNumber === remote.response.pull_request.number &&
    rejectedRequestState.path === remote.response.path &&
    rejectedRequestState.sha === remote.response.sha
      ? rejectedRequestState
      : undefined

  return {
    pending,
    requestSlug,
    requestFailure,
    requestRejection,
    refreshPending,
    start,
  }
}
