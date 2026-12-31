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

function matchesStoredState(
  stored: StoredState | undefined,
  articleId: string,
  destinationId: string | undefined,
  preview: ArticlePreview | undefined,
) {
  return (
    stored?.articleId === articleId &&
    stored.destinationId === destinationId &&
    stored.preview === preview
  )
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
    (
      currentPreview: ReadyArticlePreview,
      currentArticleUrlTemplate: string,
    ) => {
      if (destinationId === undefined) return
      const currentRequestId = requestId.current + 1
      requestId.current = currentRequestId
      const commit = (state: ArticlePreviewOgpState) => {
        setStoredState({
          articleId,
          destinationId,
          preview: currentPreview,
          state,
        })
      }
      commit({ status: 'loading' })
      void fetchOgp(fetch, currentPreview.url).match(
        (response) => {
          if (requestId.current !== currentRequestId) return
          if (!response.available) {
            commit({ status: 'failed' })
            return
          }
          if (response.image === null) {
            commit({ status: 'missing' })
            return
          }
          const imageUrl = resolvePreviewOgpImageUrl(
            response.image,
            currentPreview.url,
            currentArticleUrlTemplate,
            crypto.randomUUID(),
          )
          commit(
            imageUrl === undefined
              ? { status: 'failed' }
              : { status: 'image-loading', imageUrl },
          )
        },
        () => {
          if (requestId.current !== currentRequestId) return
          commit({ status: 'failed' })
        },
      )
    },
    [articleId, destinationId],
  )

  useEffect(() => {
    if (
      preview?.status !== 'ready' ||
      destinationId === undefined ||
      articleUrlTemplate === undefined
    )
      return
    load(preview, articleUrlTemplate)
    return () => {
      requestId.current += 1
    }
  }, [articleUrlTemplate, destinationId, load, preview])

  const currentState = matchesStoredState(
    storedState,
    articleId,
    destinationId,
    preview,
  )
    ? storedState?.state
    : preview?.status === 'ready'
      ? ({ status: 'loading' } as const)
      : undefined

  const settleImage = useCallback(
    (imageUrl: string, state: ArticlePreviewOgpState) => {
      setStoredState((current) => {
        if (
          !matchesStoredState(current, articleId, destinationId, preview) ||
          current?.state.status !== 'image-loading' ||
          current.state.imageUrl !== imageUrl
        )
          return current
        return { ...current, state }
      })
    },
    [articleId, destinationId, preview],
  )

  return {
    state: currentState,
    retry: useCallback(() => {
      if (
        preview?.status === 'ready' &&
        destinationId !== undefined &&
        articleUrlTemplate !== undefined
      )
        load(preview, articleUrlTemplate)
    }, [articleUrlTemplate, destinationId, load, preview]),
    onImageLoad: useCallback(
      (imageUrl: string) => {
        settleImage(imageUrl, { status: 'ready', imageUrl })
      },
      [settleImage],
    ),
    onImageError: useCallback(
      (imageUrl: string) => {
        settleImage(imageUrl, { status: 'failed' })
      },
      [settleImage],
    ),
  }
}
