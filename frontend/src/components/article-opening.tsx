import { Button } from '@fohte/ui/button'
import type { ReactNode } from 'react'

import { ArticleBodySkeleton } from '#components/article-body-skeleton'

export type ArticleOpeningState = 'loading' | 'failed' | 'offline'

type ArticleOpeningProps = {
  /** Empty while the title is unknown. */
  title: string
  state: ArticleOpeningState
  mobile?: boolean | undefined
  banners?: ReactNode | undefined
  onRetry: () => void
}

/** Stands in for the article while its content is not on this device, so that nothing can be edited. */
export function ArticleOpening({
  title,
  state,
  mobile = false,
  banners,
  onRetry,
}: ArticleOpeningProps) {
  return (
    <article
      className={`mx-auto flex w-full max-w-175 flex-col gap-3.5 ${mobile ? 'px-4' : ''}`}
    >
      {banners}
      {title !== '' ? (
        <h1
          className={`font-bold break-words ${mobile ? 'article-title-phone-type' : 'text-3xl leading-snug'}`}
        >
          {title}
        </h1>
      ) : state === 'loading' ? (
        <span
          aria-hidden="true"
          className="block h-4 w-7/10 bg-surface-strong"
        />
      ) : null}
      {state === 'loading' ? <ArticleBodySkeleton /> : null}
      {state === 'failed' ? (
        <div
          className="flex flex-col items-start gap-2.5 border border-foreground px-3.5 py-3 text-sm leading-relaxed"
          role="alert"
        >
          <p>
            <span aria-hidden="true" className="font-mono text-primary">
              !{' '}
            </span>
            記事を読み込めませんでした。
          </p>
          <Button
            className="h-auto border-muted-foreground-strong px-3.5 py-2 font-sans text-sm font-normal"
            onClick={onRetry}
            type="button"
            variant="outline"
          >
            もう一度読み込む
          </Button>
        </div>
      ) : null}
      {state === 'offline' ? (
        <p
          className="border border-border bg-card px-3.5 py-3 text-sm leading-relaxed text-muted-foreground-strong"
          role="status"
        >
          <span className="text-foreground">オフラインです。</span>
          この記事は、まだこの端末にありません。つながったら読み込みます。
        </p>
      ) : null}
    </article>
  )
}
