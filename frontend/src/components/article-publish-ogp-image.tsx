import { Button } from '@fohte/ui/button'
import type { ReactNode } from 'react'

import type { ArticlePreviewOgpState } from '#hooks/use-article-preview-ogp'
import type { ArticlePreview } from '#lib/article-export-api'

export function ArticlePublishOgpImage({
  preview,
  state,
  onRetry,
  onImageLoad,
  onImageError,
}: {
  preview: ArticlePreview | undefined
  state: ArticlePreviewOgpState | undefined
  onRetry: () => void
  onImageLoad: (imageUrl: string) => void
  onImageError: (imageUrl: string) => void
}) {
  if (preview === undefined || preview.status === 'failed') return null
  if (preview.status === 'building') {
    return (
      <OgpImageFrame>
        <span className="article-publish-ogp-image-state">
          preview ができると表示します。
        </span>
      </OgpImageFrame>
    )
  }
  if (
    state === undefined ||
    state.status === 'loading' ||
    state.status === 'image-loading'
  ) {
    return (
      <OgpImageFrame>
        <span className="article-publish-ogp-image-state">
          OG 画像を読み込んでいます…
        </span>
        {state?.status === 'image-loading' ? (
          <img
            alt=""
            className="hidden"
            onError={() => {
              onImageError(state.imageUrl)
            }}
            onLoad={() => {
              onImageLoad(state.imageUrl)
            }}
            src={state.imageUrl}
          />
        ) : null}
      </OgpImageFrame>
    )
  }
  if (state.status === 'failed') {
    return (
      <OgpImageFrame>
        <span className="article-publish-ogp-image-state text-foreground">
          <span className="font-mono text-destructive">!</span> OG
          画像を読み込めませんでした。
        </span>
        <Button
          className="article-publish-action-text h-12 border-muted-foreground-strong bg-transparent px-4 font-normal text-foreground md:article-publish-action-text-desktop md:article-publish-retry-button"
          onClick={onRetry}
          type="button"
          variant="outline"
        >
          もう一度読み込む
        </Button>
      </OgpImageFrame>
    )
  }
  if (state.status === 'missing') {
    return (
      <p className="article-publish-ogp-image-state text-muted-foreground-strong">
        この記事には OG 画像がありません。
      </p>
    )
  }
  return (
    <section className="flex w-full flex-col items-start gap-2">
      <span className="text-xs text-muted-foreground-strong">OG 画像</span>
      <a
        aria-label="OG 画像を原寸で開く"
        className="article-publish-ogp-image-media-link block"
        href={state.imageUrl}
        rel="noreferrer"
        target="_blank"
      >
        <img
          alt="記事の OG 画像"
          className="article-publish-ogp-image-media block border border-border bg-muted"
          src={state.imageUrl}
        />
      </a>
    </section>
  )
}

function OgpImageFrame({ children }: { children: ReactNode }) {
  return (
    <section className="flex w-full flex-col items-start gap-2">
      <span className="text-xs text-muted-foreground-strong">OG 画像</span>
      <div className="article-publish-ogp-image-frame flex flex-col items-center justify-center gap-3 border border-border bg-muted p-3 text-center text-sm leading-relaxed text-muted-foreground-strong">
        {children}
      </div>
    </section>
  )
}
