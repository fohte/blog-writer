import type { ArticleFileSyncChangedLine } from '#lib/article-file-sync-diff-lines'

type ArticlePublishDiffViewProps = {
  lines: ArticleFileSyncChangedLine[]
}

export function ArticlePublishDiffView({ lines }: ArticlePublishDiffViewProps) {
  const added = lines.filter(({ kind }) => kind === 'added').length
  const removed = lines.filter(({ kind }) => kind === 'removed').length

  return (
    <section aria-label="差分" className="flex min-w-0 flex-col gap-2">
      <div className="flex items-baseline gap-3 text-xs text-muted-foreground-strong">
        <h3 className="font-normal">差分</h3>
        <span className="font-mono">
          <span className="text-green-400">+{added}</span>{' '}
          <span className="text-red-400">−{removed}</span>
        </span>
      </div>
      <div className="max-h-96 overflow-auto bg-card py-2 font-mono text-xs leading-relaxed">
        {lines.map(({ kind, text }, index) => (
          <div
            className={`flex min-w-0 gap-1 px-3 ${kind === 'removed' ? 'bg-red-400/12 text-red-400' : 'bg-green-400/12 text-green-400'}`}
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
