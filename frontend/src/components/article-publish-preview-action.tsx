import { Button } from '@fohte/ui/button'

import type { ArticlePreview } from '#lib/article-export-api'

export function ArticlePublishPreviewAction({
  preview,
}: {
  preview: ArticlePreview | undefined
}) {
  if (preview === undefined) return null
  if (preview.status === 'building') {
    return (
      <div className="flex flex-col gap-1.5">
        <Button
          className="article-publish-action-text h-12 w-full md:article-publish-action-text-desktop md:h-9 md:w-auto"
          disabled
          type="button"
          variant="outline"
        >
          ◐ preview を作成中
        </Button>
        <p className="text-sm leading-relaxed text-muted-foreground-strong">
          1 分ほどかかります。
        </p>
      </div>
    )
  }
  if (preview.status === 'ready') {
    return (
      <a
        className="article-publish-action-text inline-flex h-12 w-full items-center justify-center border border-muted-foreground-strong px-4 text-foreground hover:bg-muted md:article-publish-action-text-desktop md:h-9 md:w-auto"
        href={preview.url}
        rel="noreferrer"
        target="_blank"
      >
        preview を開く ↗
      </a>
    )
  }
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-sm leading-relaxed text-foreground" role="status">
        <span className="font-mono text-destructive">!</span> preview
        を作れませんでした。
      </p>
      {preview.log_url === null ? null : (
        <a
          className="article-publish-action-text inline-flex h-12 w-full items-center justify-center border border-muted-foreground-strong px-4 text-foreground hover:bg-muted md:article-publish-action-text-desktop md:h-9 md:w-auto"
          href={preview.log_url}
          rel="noreferrer"
          target="_blank"
        >
          CI のログを見る ↗
        </a>
      )}
    </div>
  )
}
