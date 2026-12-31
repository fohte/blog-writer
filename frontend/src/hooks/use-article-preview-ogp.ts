import { useCallback, useEffect, useRef, useState } from 'react'

import type { ArticlePreview } from '#lib/article-export-api'
import { resolvePreviewOgpImageUrl } from '#lib/article-preview-ogp'
import { fetchOgp } from '#lib/ogp-api'

export type ArticlePreviewOgpState =
  | { status: 'loading' }
  | { status: 'image-loading'; imageUrl: string }
  | { status: 'failed' }
  | { status: 'missing' }
  | { status: 'ready'; imageUrl: string }

type ReadyArticlePreview = Extract<ArticlePreview, { status: 'ready' }>

type StoredState = {
  articleId: string
  destinationId: string
  preview: ReadyArticlePreview
  state: ArticlePreviewOgpState
}

export function useArticlePreviewOgp({
  articleId,
  destinationId,
  articleUrlTemplate,
  preview,
}: {
  articleId: string
  destinationId: string | undefined
  articleUrlTemplate: string | undefined
  preview: ArticlePreview | undefined
}) {
  const [storedState, setStoredState] = useState<StoredState>()
  const requestId = useRef(0)

  const load = useCallback(
    (currentPreview: ReadyArticlePreview) => {
      const currentArticleUrlTemplate = articleUrlTemplate
      if (
        destinationId === undefined ||
        currentArticleUrlTemplate === undefined
      )
        return
      const currentRequestId = requestId.current + 1
      requestId.current = currentRequestId
      setStoredState({
        articleId,
        destinationId,
        preview: currentPreview,
        state: { status: 'loading' },
      })
      void fetchOgp(fetch, currentPreview.url).match(
        (response) => {
          if (requestId.current !== currentRequestId) return
          if (!response.available) {
            setStoredState({
              articleId,
              destinationId,
              preview: currentPreview,
              state: { status: 'failed' },
            })
            return
          }
          if (response.image === null) {
            setStoredState({
              articleId,
              destinationId,
              preview: currentPreview,
              state: { status: 'missing' },
            })
            return
          }
          const imageUrl = resolvePreviewOgpImageUrl(
            response.image,
            currentPreview.url,
            currentArticleUrlTemplate,
          )
          setStoredState({
            articleId,
            destinationId,
            preview: currentPreview,
            state:
              imageUrl === undefined
                ? { status: 'failed' }
                : { status: 'image-loading', imageUrl },
          })
        },
        () => {
          if (requestId.current !== currentRequestId) return
          setStoredState({
            articleId,
            destinationId,
            preview: currentPreview,
            state: { status: 'failed' },
          })
        },
      )
    },
    [articleId, articleUrlTemplate, destinationId],
  )

  useEffect(() => {
    if (preview?.status !== 'ready') return
    load(preview)
    return () => {
      requestId.current += 1
    }
  }, [load, preview])

  const currentState =
    storedState?.articleId === articleId &&
    storedState.destinationId === destinationId &&
    storedState.preview === preview
      ? storedState.state
      : preview?.status === 'ready'
        ? ({ status: 'loading' } as const)
        : undefined

  return {
    state: currentState,
    retry: useCallback(() => {
      if (preview?.status === 'ready') load(preview)
    }, [load, preview]),
    onImageLoad: useCallback(
      (imageUrl: string) => {
        setStoredState((current) => {
          if (
            current?.articleId !== articleId ||
            current.destinationId !== destinationId ||
            current.preview !== preview ||
            current.state.status !== 'image-loading' ||
            current.state.imageUrl !== imageUrl
          )
            return current
          return { ...current, state: { status: 'ready', imageUrl } }
        })
      },
      [articleId, destinationId, preview],
    ),
    onImageError: useCallback(
      (imageUrl: string) => {
        setStoredState((current) => {
          if (
            current?.articleId !== articleId ||
            current.destinationId !== destinationId ||
            current.preview !== preview ||
            current.state.status !== 'image-loading' ||
            current.state.imageUrl !== imageUrl
          )
            return current
          return { ...current, state: { status: 'failed' } }
        })
      },
      [articleId, destinationId, preview],
    ),
  }
}
