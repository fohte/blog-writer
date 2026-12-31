import { Button } from '@fohte/ui/button'
import type { ReactNode } from 'react'

import { SyncStatus } from '#components/sync-status'
import type { SyncState } from '#lib/sync-client'

type ArticlePublishPageProps = {
  articleTitle: string
  mobile: boolean
  syncStatus?: SyncState | undefined
  destinationError?: boolean | undefined
  onBack: () => void
  onRetryDestinations: () => void
  children?: ReactNode
}

export function ArticlePublishPage({
  articleTitle,
  mobile,
  syncStatus,
  destinationError = false,
  onBack,
  onRetryDestinations,
  children,
}: ArticlePublishPageProps) {
  return (
    <div className="flex min-h-dvh flex-col">
      {mobile ? (
        <header className="flex h-13 shrink-0 items-center gap-2 border-b border-border px-2 pr-4">
          <button
            aria-label="本文に戻る"
            className="flex size-11 items-center justify-center text-xl"
            onClick={onBack}
            type="button"
          >
            ‹
          </button>
          <span className="min-w-0 flex-1 truncate text-sm font-bold">
            公開
          </span>
          {syncStatus ? <SyncStatus state={syncStatus} /> : null}
        </header>
      ) : (
        <header className="article-publish-page-header flex min-h-12 shrink-0 items-center gap-5 border-b border-border px-4 py-2 text-muted-foreground-strong">
          <button
            className="shrink-0 hover:text-foreground"
            onClick={onBack}
            type="button"
          >
            ← 本文に戻る
          </button>
          <span className="min-w-0 flex-1 truncate">{articleTitle}</span>
          {syncStatus ? <SyncStatus state={syncStatus} /> : null}
        </header>
      )}
      <main
        className={
          mobile
            ? 'mx-auto flex w-full flex-1 flex-col gap-5 px-4 py-5'
            : 'mx-auto flex w-full max-w-190 flex-1 flex-col gap-6 px-4 py-9 lg:px-0'
        }
      >
        {mobile ? null : (
          <h1 className="article-publish-page-heading font-bold">公開</h1>
        )}
        {destinationError ? (
          <div className="flex flex-col items-start gap-4">
            <p
              aria-live="assertive"
              className="article-publish-error"
              role="alert"
            >
              <span className="font-mono text-destructive">!</span>{' '}
              公開先を読み込めませんでした。
            </p>
            <Button
              className="article-publish-retry-button h-auto justify-start rounded-none border-muted-foreground-strong font-normal"
              onClick={onRetryDestinations}
              type="button"
              variant="outline"
            >
              もう一度読み込む
            </Button>
          </div>
        ) : (
          children
        )}
      </main>
    </div>
  )
}
