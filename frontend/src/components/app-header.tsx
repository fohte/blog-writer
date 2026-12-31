import type { ReactNode } from 'react'

type AppHeaderProps = {
  status?: ReactNode
  articleTitle?: string | undefined
  actions?: ReactNode
  compact?: boolean | undefined
  onHome?: (() => void) | undefined
}

export function AppHeader({
  status,
  articleTitle,
  actions,
  compact = false,
  onHome,
}: AppHeaderProps) {
  const logo = (
    <>
      <span aria-hidden="true" className="text-primary">
        &gt;
      </span>
      blog-writer
    </>
  )

  return (
    <header
      className={`flex min-h-12 flex-wrap items-center gap-y-3 border-b border-border px-4 py-2 ${compact ? 'gap-x-4' : 'gap-x-5'}`}
    >
      {onHome ? (
        <button
          className="flex gap-1.5 font-mono text-sm font-bold"
          onClick={onHome}
          title="記事の一覧へ"
          type="button"
        >
          {logo}
        </button>
      ) : (
        <span className="flex gap-1.5 font-mono text-sm font-bold">{logo}</span>
      )}
      {articleTitle === undefined ? (
        <span className="flex-1" />
      ) : (
        <span className="min-w-0 flex-1 basis-60 truncate text-sm text-muted-foreground-strong">
          記事 / {articleTitle}
        </span>
      )}
      <div
        className={`ml-auto flex items-center ${compact ? 'gap-x-4' : 'gap-x-5'}`}
      >
        {status}
        {actions}
      </div>
    </header>
  )
}
