import type { ReactNode } from 'react'

export interface ArticleListNoticeProps {
  /** Shown on the same line, before the message. */
  children?: ReactNode
  message: string
  actionLabel: string
  onAction: () => void
}

export function ArticleListNotice({
  children,
  message,
  actionLabel,
  onAction,
}: ArticleListNoticeProps) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
      {children}
      <p className="min-w-0 wrap-anywhere" role="alert">
        <span className="font-mono text-destructive">!</span> {message}
      </p>
      <button
        className="whitespace-nowrap text-muted-foreground-strong underline underline-offset-3"
        onClick={onAction}
        type="button"
      >
        {actionLabel}
      </button>
    </div>
  )
}
