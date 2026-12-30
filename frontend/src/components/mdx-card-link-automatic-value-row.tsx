interface MdxCardLinkAutomaticValueRowProps {
  automatic: string
  onReset: () => void
  value: string
}

export function MdxCardLinkAutomaticValueRow({
  automatic,
  onReset,
  value,
}: MdxCardLinkAutomaticValueRowProps) {
  if (value.length === 0 || automatic.length === 0) return null

  return (
    <div className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground-strong sm:flex-row sm:items-center sm:gap-3">
      <span className="overflow-hidden text-ellipsis whitespace-nowrap sm:flex-1">
        自動取得: {automatic}
      </span>
      <button
        className="h-11 self-start border border-border px-3.5 text-sm text-foreground sm:h-auto sm:border-0 sm:px-0 sm:text-xs sm:underline sm:underline-offset-3"
        onClick={onReset}
        type="button"
      >
        自動取得に戻す
      </button>
    </div>
  )
}
