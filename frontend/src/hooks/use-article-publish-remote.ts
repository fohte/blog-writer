import { useCallback, useEffect, useRef, useState } from 'react'

import { getArticlePublishTargetState } from '#article/article-publish-content'
import {
  type ArticleFileResponse,
  type ArticlePreview,
  ExportApiError,
  getExportArticleFile,
  getExportArticlePreview,
} from '#lib/article-export-api'

type ArticleFileState = {
  articleId: string
  destinationId: string
  response: ArticleFileResponse
}

type PreviewState = {
  articleId: string
  destinationId: string
  pullNumber: number
  preview: ArticlePreview
}

type RefreshResult = { ok: true; response: ArticleFileResponse } | { ok: false }

export function useArticlePublishRemote({
  articleId,
  destinationId,
  pathTemplate,
  previewEnabled,
  comparisonReady,
  frontmatter,
  slug,
}: {
  articleId: string
  destinationId: string | undefined
  pathTemplate: string
  previewEnabled: boolean
  comparisonReady: boolean
  frontmatter: string
  slug: string
}) {
  const [status, setStatus] = useState<
    'idle' | 'checking' | 'ready' | 'failed'
  >('idle')
  const [fileState, setFileState] = useState<ArticleFileState>()
  const [previewState, setPreviewState] = useState<PreviewState>()
  const [error, setError] = useState<string>()
  const [isInitialCheck, setIsInitialCheck] = useState(true)
  const targetRef = useRef<{ date?: string; slug: string } | undefined>(
    undefined,
  )
  const hasCheckedRef = useRef(false)
  const autoReadKey = useRef<string | undefined>(undefined)
  const requestId = useRef(0)
  const previewRequestId = useRef(0)
  const previewReadInProgress = useRef(false)
  const previewStateRef = useRef(previewState)
  previewStateRef.current = previewState

  const currentResponse =
    fileState?.articleId === articleId &&
    fileState.destinationId === destinationId
      ? fileState.response
      : undefined
  const targetState = getArticlePublishTargetState({
    frontmatter,
    path: currentResponse?.path ?? null,
    pathTemplate,
    published: currentResponse?.published,
    remoteContent: currentResponse?.content ?? null,
    slug,
  })
  const target = targetState.targetState.target
  targetRef.current = target

  const readPreview = useCallback(
    async (pullNumber: number) => {
      if (destinationId === undefined || !previewEnabled) return
      const target = targetRef.current
      if (target === undefined) return
      const currentPreviewRequestId = previewRequestId.current + 1
      previewRequestId.current = currentPreviewRequestId
      previewReadInProgress.current = true
      const result = await getExportArticlePreview(
        fetch,
        destinationId,
        articleId,
        target.slug,
        target.date,
      ).match(
        (response) => ({ response }) as const,
        (previewError) => ({ previewError }) as const,
      )
      if (previewRequestId.current !== currentPreviewRequestId) return
      previewReadInProgress.current = false
      if ('response' in result) {
        setPreviewState(
          result.response.preview === null
            ? undefined
            : {
                articleId,
                destinationId,
                pullNumber,
                preview: result.response.preview,
              },
        )
      } else {
        console.warn('Article preview request failed', result.previewError)
        const previous = previewStateRef.current
        if (
          previous?.articleId !== articleId ||
          previous.destinationId !== destinationId ||
          previous.pullNumber !== pullNumber
        ) {
          setPreviewState(undefined)
        }
      }
    },
    [articleId, destinationId, previewEnabled],
  )

  const refresh = useCallback(async (): Promise<RefreshResult> => {
    const target = targetRef.current
    if (destinationId === undefined || target === undefined) {
      requestId.current += 1
      previewRequestId.current += 1
      previewReadInProgress.current = false
      setStatus('idle')
      setError(undefined)
      hasCheckedRef.current = true
      setIsInitialCheck(false)
      return { ok: false }
    }

    const currentRequestId = requestId.current + 1
    requestId.current = currentRequestId
    setIsInitialCheck(!hasCheckedRef.current)
    setStatus('checking')
    setError(undefined)
    const result = await getExportArticleFile(
      fetch,
      destinationId,
      articleId,
      target.slug,
      target.date,
    ).match(
      (response) => ({ response }) as const,
      (requestError) => ({ requestError }) as const,
    )
    if (requestId.current !== currentRequestId) return { ok: false }
    hasCheckedRef.current = true
    if ('requestError' in result) {
      setStatus('failed')
      setError(
        result.requestError instanceof ExportApiError &&
          result.requestError.status >= 500
          ? '公開先を確認できませんでした。GitHub に接続できません。'
          : '公開先を確認できませんでした。',
      )
      return { ok: false }
    }

    setFileState({ articleId, destinationId, response: result.response })
    setStatus('ready')
    const pull = result.response.pull_request
    if (pull?.state === 'open' && previewEnabled) {
      void readPreview(pull.number)
    } else {
      previewRequestId.current += 1
      previewReadInProgress.current = false
      setPreviewState(undefined)
    }
    return { ok: true, response: result.response }
  }, [articleId, destinationId, previewEnabled, readPreview])

  useEffect(() => {
    if (!comparisonReady || destinationId === undefined) return
    if (target === undefined) {
      requestId.current += 1
      previewRequestId.current += 1
      previewReadInProgress.current = false
      if (status === 'checking') {
        autoReadKey.current = undefined
        setStatus('idle')
      }
      setError(undefined)
      hasCheckedRef.current = true
      setIsInitialCheck(false)
      return
    }
    const key = JSON.stringify([articleId, destinationId, slug])
    if (autoReadKey.current === key) return
    autoReadKey.current = key
    void refresh()
  }, [
    articleId,
    comparisonReady,
    destinationId,
    refresh,
    slug,
    status,
    target !== undefined,
  ])

  const response =
    fileState?.articleId === articleId &&
    fileState.destinationId === destinationId
      ? fileState.response
      : undefined
  const pullNumber =
    response?.pull_request?.state === 'open'
      ? response.pull_request.number
      : undefined
  const preview =
    previewState?.articleId === articleId &&
    previewState.destinationId === destinationId &&
    previewState.pullNumber === pullNumber
      ? previewState.preview
      : undefined

  useEffect(() => {
    if (
      status !== 'ready' ||
      preview?.status !== 'building' ||
      pullNumber === undefined
    )
      return
    const interval = window.setInterval(() => {
      if (!previewReadInProgress.current) void readPreview(pullNumber)
    }, 15_000)
    return () => {
      window.clearInterval(interval)
    }
  }, [preview?.status, pullNumber, readPreview, status])

  useEffect(
    () => () => {
      requestId.current += 1
      previewRequestId.current += 1
    },
    [],
  )

  return {
    error,
    isInitialCheck,
    preview,
    refresh,
    response,
    status,
  }
}
