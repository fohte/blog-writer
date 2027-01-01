import { Button } from '@fohte/ui/button'

type ArticleEditorImportBannerProps = {
  kind: 'github' | 'both' | 'imported'
  mobile: boolean
  onOpenDiff: () => void
  onImport: () => void
  onUndo: () => void
}

const messages = {
  github: 'GitHub に、本文にない変更があります。',
  both: 'GitHub と本文の両方に変更があります。',
  imported: 'GitHub での変更を本文に取り込みました。',
}

export function ArticleEditorImportBanner({
  kind,
  mobile,
  onOpenDiff,
  onImport,
  onUndo,
}: ArticleEditorImportBannerProps) {
  const actions =
    kind === 'imported'
      ? [{ label: '元に戻す', onClick: onUndo }]
      : [
          { label: '差分を見る', onClick: onOpenDiff },
          ...(kind === 'github'
            ? [{ label: '本文に取り込む', onClick: onImport }]
            : []),
        ]
  const buttons = actions.map(({ label, onClick }) => (
    <Button
      className={`shrink-0 rounded-none border-muted-foreground-strong font-sans font-normal ${
        mobile
          ? 'h-11 px-3.5 text-sm'
          : 'editor-import-banner-action h-auto px-3.75 py-2'
      }`}
      key={label}
      onClick={onClick}
      type="button"
      variant="outline"
    >
      {label}
    </Button>
  ))

  return (
    <div
      className={`editor-import-banner-text border-foreground ${
        mobile
          ? 'flex flex-col gap-2.5 border-b px-4 py-2.5'
          : 'flex items-center gap-2.5 border px-3.5 py-2.5'
      }`}
    >
      <p className={mobile ? '' : 'min-w-0 flex-1'} role="status">
        {kind === 'imported' ? null : (
          <>
            <span aria-hidden="true" className="font-mono text-destructive">
              !
            </span>{' '}
          </>
        )}
        {messages[kind]}
      </p>
      {mobile ? <div className="flex gap-2">{buttons}</div> : buttons}
    </div>
  )
}
