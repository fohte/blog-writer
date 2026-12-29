import type { ReactNode } from 'react'

type MobileEditorHeaderProps = {
  title: string
  status?: ReactNode
  onExport?: (() => void) | undefined
  onBack: () => void
}

export function MobileEditorHeader({
  title,
  status,
  onExport,
  onBack,
}: MobileEditorHeaderProps) {
  return (
    <header className="flex h-13 shrink-0 items-center gap-2 border-b border-border px-2">
      <button
        aria-label="記事一覧"
        className="flex size-11 items-center justify-center text-xl"
        onClick={onBack}
        type="button"
      >
        ‹
      </button>
      <span className="min-w-0 flex-1 truncate text-sm font-bold">{title}</span>
      {status}
      {onExport ? (
        <button
          className="h-11 shrink-0 px-2 text-sm"
          onClick={onExport}
          type="button"
        >
          書き出し
        </button>
      ) : null}
    </header>
  )
}
