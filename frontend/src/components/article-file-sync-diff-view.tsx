import { getArticleFileSyncChangedLines } from '#lib/article-file-sync-diff-lines'

type ArticleFileSyncDiffViewProps = {
  original: string
  modified: string
}

export function ArticleFileSyncDiffView({
  original,
  modified,
}: ArticleFileSyncDiffViewProps) {
  const changedLines = getArticleFileSyncChangedLines(original, modified)

  return (
    <section
      aria-label="ファイルの差分"
      className="flex min-w-0 flex-col gap-2"
      role="region"
    >
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h2 className="shrink-0 text-xs font-normal text-muted-foreground-strong">
          ファイルとの差分
        </h2>
        <p className="article-file-sync-diff-legend font-mono whitespace-pre-wrap text-muted-foreground-strong">
          <span>- ファイルの内容</span>
          {'   '}
          <span>+ アプリの本文</span>
        </p>
      </div>
      <div className="article-file-sync-diff-lines overflow-hidden bg-background py-2 font-mono text-xs">
        {changedLines.map(({ kind, text }, index) => (
          <div
            className={`flex min-w-0 gap-1 px-3 ${kind === 'removed' ? 'bg-red-400/[0.12] text-red-400' : 'bg-green-400/[0.12] text-green-400'}`}
            key={`${kind}-${String(index)}`}
          >
            <span aria-hidden="true" className="shrink-0">
              {kind === 'removed' ? '-' : '+'}
            </span>
            <span className="min-w-0 whitespace-pre-wrap break-all">
              {text}
            </span>
          </div>
        ))}
      </div>
    </section>
  )
}
