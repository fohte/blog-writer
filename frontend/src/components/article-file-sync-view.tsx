import { Button } from '@fohte/ui/button'
import { Input } from '@fohte/ui/input'
import { useId } from 'react'

import { TextDiffView } from '#components/text-diff-view'
import type { ArticleFileSyncStatus } from '#lib/file-sync-api'
import { normalizeLineEndings } from '#lib/normalize-line-endings'

type ArticleFileSyncViewProps = {
  status: ArticleFileSyncStatus
  path: string
  directory?: string | null | undefined
  content?: string | null | undefined
  contentHash?: string | null | undefined
  body: string
  busy?: boolean | undefined
  error?: string | undefined
  onPathChange: (path: string) => void
  onSetPath: () => void
  onImport: () => void
  onOverwrite: () => void
  onClose: () => void
}

const statusLabels: Record<ArticleFileSyncStatus, string> = {
  unset: '未設定',
  synced: '同期済み',
  external_changed: '外部で変更あり',
}

export function ArticleFileSyncView({
  status,
  path,
  directory,
  content,
  contentHash,
  body,
  busy = false,
  error,
  onPathChange,
  onSetPath,
  onImport,
  onOverwrite,
  onClose,
}: ArticleFileSyncViewProps) {
  const pathId = useId()
  const fileExists = content !== null && content !== undefined
  const showDiff = status === 'external_changed' && fileExists
  const fileMissing =
    status === 'external_changed' &&
    content === null &&
    error === undefined &&
    !busy

  return (
    <div className="flex flex-col gap-4">
      <p className="article-file-sync-copy text-muted-foreground-strong">
        本文を編集すると、このファイルに自動で書き込みます。ファイル側の変更は自動では取り込みません。
      </p>
      <dl className="article-file-sync-metadata text-xs text-muted-foreground-strong">
        <dt>状態</dt>
        <dd className="min-w-0 break-all font-mono text-foreground">
          {status === 'unset' ? null : (
            <span
              aria-hidden="true"
              className={
                status === 'external_changed' ? 'text-destructive' : ''
              }
            >
              {status === 'synced' ? '✓ ' : '! '}
            </span>
          )}
          <span aria-live="polite" data-state={status} role="status">
            {statusLabels[status]}
          </span>
        </dd>
        {directory !== undefined &&
        directory !== null &&
        directory.length > 0 ? (
          <>
            <dt>同期フォルダー</dt>
            <dd className="min-w-0 break-all font-mono text-foreground">
              {directory}
            </dd>
          </>
        ) : null}
      </dl>
      <div className="flex flex-col gap-1.5">
        <label
          className="text-xs font-bold text-muted-foreground-strong"
          htmlFor={pathId}
        >
          同期フォルダー配下のパス
        </label>
        <div className="flex gap-2">
          <Input
            autoComplete="off"
            className="article-file-sync-path-input h-11 font-mono text-base sm:article-file-sync-path-input-desktop sm:h-9"
            disabled={busy}
            id={pathId}
            onChange={(event) => {
              onPathChange(event.currentTarget.value)
            }}
            placeholder="notes/example.md"
            value={path}
          />
          <Button
            className="article-file-sync-control h-11 rounded-none px-4 sm:h-9"
            disabled={busy || path.trim().length === 0}
            onClick={onSetPath}
            type="button"
            variant="outline"
          >
            指定
          </Button>
        </div>
      </div>
      {showDiff ? (
        <>
          <section className="flex flex-col gap-2">
            <h2 className="text-xs font-medium text-muted-foreground-strong">
              ファイルとの差分
            </h2>
            <TextDiffView
              modified={body}
              modifiedLabel="アプリの本文"
              original={normalizeLineEndings(content)}
              originalLabel="ファイルの内容"
            />
          </section>
          <p className="article-file-sync-copy text-muted-foreground-strong">
            ファイルへの書き込みだけ止めています。取り込んだ内容は 1
            回の取り消しで戻せます。
          </p>
        </>
      ) : null}
      {fileMissing ? (
        <p className="article-file-sync-copy text-muted-foreground-strong">
          同期先のファイルが見つかりません。作り直すか、パスを指定し直してください。
        </p>
      ) : null}
      {busy ? (
        <p
          aria-live="polite"
          className="text-sm text-muted-foreground-strong"
          role="status"
        >
          同期しています…
        </p>
      ) : null}
      {error !== undefined && error.length > 0 ? (
        <p
          aria-live="assertive"
          className="text-sm text-destructive"
          role="alert"
        >
          {error}
        </p>
      ) : null}
      <div
        className={
          showDiff || fileMissing
            ? 'flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end'
            : 'flex justify-end'
        }
      >
        <Button
          className="article-file-sync-control h-11 rounded-none border-border-strong px-4 sm:h-9"
          onClick={onClose}
          type="button"
          variant="outline"
        >
          閉じる
        </Button>
        {showDiff ? (
          <>
            <Button
              className="article-file-sync-control h-11 rounded-none border-border-strong px-4 sm:h-9"
              disabled={busy}
              onClick={onOverwrite}
              type="button"
              variant="outline"
            >
              アプリの内容で上書き
            </Button>
            <Button
              className="article-file-sync-control h-11 rounded-none px-4 sm:h-9"
              disabled={busy || contentHash == null}
              onClick={onImport}
              type="button"
              variant="solid"
            >
              ファイルの内容を取り込む
            </Button>
          </>
        ) : null}
        {fileMissing ? (
          <Button
            className="article-file-sync-control h-11 rounded-none px-4 sm:h-9"
            onClick={onOverwrite}
            type="button"
            variant="solid"
          >
            作り直す
          </Button>
        ) : null}
      </div>
    </div>
  )
}
