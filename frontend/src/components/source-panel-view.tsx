import { Button } from '@fohte/ui/button'
import { Input } from '@fohte/ui/input'
import { List } from '@fohte/ui/list'
import { Textarea } from '@fohte/ui/textarea'
import {
  type ClipboardEvent,
  type DragEvent,
  type SyntheticEvent,
  useRef,
} from 'react'

import type { Finding, Source } from '#article/index'
import { isUnfetchedSource } from '#article/index'
import {
  type SourceDetailBodyState,
  SourceDetailView,
} from '#components/source-detail-view'
import { getSourceLocation, getSourceState } from '#research/source-format'

export type PendingSource = { id: string; label: string }

export type SourceEvidence = {
  sourceId: string | null
  needsReview: boolean
  edited: boolean
}

type SourcePanelViewProps = {
  sources: Source[]
  findings: Finding[]
  evidence: SourceEvidence[]
  pending: PendingSource[]
  selectedSourceId: string | null
  bodyState: SourceDetailBodyState
  isMobile: boolean
  openFindingId?: string
  pasteTargetId: string | null
  pastedBody: string
  error?: string | undefined
  onAddUrl: (text: string) => boolean
  onAddFile: (file: File) => void
  onDrop: (event: DragEvent<HTMLElement>) => void
  onDragOver: (event: DragEvent<HTMLElement>) => void
  onPaste: (event: ClipboardEvent<HTMLElement>) => void
  onSelectSource: (id: string) => void
  onBackToSources: () => void
  onClosePanel: () => void
  onRetryBody: () => void
  onDeleteSource: (id: string) => void
  onPasteTarget: (id: string | null) => void
  onPastedBodyChange: (body: string) => void
  onSavePastedBody: (source: Source) => void
  /** ISO time this device last left the sources tab, or null if it never opened it. */
  seenAt?: string | null | undefined
}

// Mirrors the extensions the source body import accepts.
const acceptedFileTypes = '.pdf,.md,.markdown,.txt'
const importingLabel = '取り込み中'

function countEvidence(evidence: SourceEvidence[], sourceId: string) {
  const items = evidence.filter((item) => item.sourceId === sourceId)
  return {
    total: items.length,
    needsReview: items.filter((item) => item.needsReview).length,
    edited: items.filter((item) => item.edited).length,
  }
}

export function SourcePanelView({
  sources,
  findings,
  evidence,
  pending,
  selectedSourceId,
  bodyState,
  isMobile,
  openFindingId,
  pasteTargetId,
  pastedBody,
  error,
  onAddUrl,
  onAddFile,
  onDrop,
  onDragOver,
  onPaste,
  onSelectSource,
  onBackToSources,
  onClosePanel,
  onRetryBody,
  onDeleteSource,
  onPasteTarget,
  onPastedBodyChange,
  onSavePastedBody,
  seenAt = null,
}: SourcePanelViewProps) {
  const fileInput = useRef<HTMLInputElement>(null)
  const selectedSource = sources.find(
    (source) =>
      source.id === selectedSourceId &&
      (source.status === 'ready' || source.status === 'analysisFailed'),
  )

  const submitUrl = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const url = new FormData(form).get('url')
    if (typeof url === 'string' && onAddUrl(url)) form.reset()
  }

  return (
    <section
      aria-label={selectedSource ? '資料の詳細' : undefined}
      aria-labelledby={selectedSource ? undefined : 'source-panel-heading'}
      className={
        selectedSource ? 'flex h-full min-h-0 flex-col' : 'flex flex-col gap-3'
      }
      onDragOver={onDragOver}
      onDrop={onDrop}
      onPaste={onPaste}
      tabIndex={0}
    >
      {error === undefined ? null : <p role="alert">{error}</p>}

      {selectedSource ? (
        <SourceDetailView
          bodyState={bodyState}
          findings={findings.filter(
            (finding) => finding.sourceId === selectedSource.id,
          )}
          isMobile={isMobile}
          onBack={onBackToSources}
          onClose={onClosePanel}
          onRetry={onRetryBody}
          openFindingId={openFindingId}
          source={selectedSource}
        />
      ) : (
        <>
          <h2 className="sr-only" id="source-panel-heading">
            資料
          </h2>

          <form className="flex gap-2" onSubmit={submitUrl}>
            <Input
              aria-label="URL を追加"
              className="min-w-0 flex-1"
              name="url"
              placeholder="URL を貼って追加"
            />
            <Button
              onClick={() => {
                fileInput.current?.click()
              }}
              type="button"
              variant="outline"
            >
              ファイル
            </Button>
            <input
              accept={acceptedFileTypes}
              aria-label="ファイルを追加"
              className="hidden"
              multiple
              onChange={(event) => {
                const input = event.currentTarget
                ;[...(input.files ?? [])].forEach(onAddFile)
                input.value = ''
              }}
              ref={fileInput}
              type="file"
            />
          </form>

          {sources.length === 0 && pending.length === 0 ? (
            <p className="py-3 text-sm text-muted-foreground">
              資料はありません。URL やファイルを追加すると、本文を保存します。
            </p>
          ) : null}

          <List aria-label="資料一覧">
            {pending
              .filter(({ id }) => !sources.some((source) => source.id === id))
              .map((item) => (
                <div
                  className="flex flex-col gap-0.5 border-b border-border px-2 py-2.5 text-sm last:border-b-0"
                  key={item.id}
                  role="listitem"
                >
                  <span className="truncate font-semibold text-muted-foreground">
                    {item.label}
                  </span>
                  <p
                    className="font-mono text-xs text-muted-foreground"
                    role="status"
                  >
                    {importingLabel}
                  </p>
                </div>
              ))}
            {sources.map((source) => {
              const counts = countEvidence(evidence, source.id)
              const isPending = pending.some((item) => item.id === source.id)
              const openable =
                source.status === 'ready' || source.status === 'analysisFailed'
              const pasting = pasteTargetId === source.id
              const details = [
                getSourceLocation(source),
                getSourceState(source, isPending),
                ...(counts.edited > 0
                  ? [`確認後に編集 ${counts.edited.toString()}`]
                  : []),
              ]
              return (
                <div
                  className="flex flex-col gap-0.5 border-b border-border px-2 py-2.5 text-sm last:border-b-0"
                  key={source.id}
                  role="listitem"
                >
                  <div className="flex items-start gap-2">
                    {openable ? (
                      <button
                        className="min-w-0 flex-1 text-left"
                        onClick={() => {
                          onSelectSource(source.id)
                        }}
                        type="button"
                      >
                        <span className="block truncate font-semibold">
                          {source.title}
                        </span>
                      </button>
                    ) : (
                      <span className="min-w-0 flex-1 truncate font-semibold">
                        {source.title}
                      </span>
                    )}
                    {counts.total > 0 ? (
                      <span className="shrink-0 font-mono text-xs text-muted-foreground">
                        根拠 {counts.total}
                        {counts.needsReview > 0
                          ? ` · 要確認 ${counts.needsReview.toString()}`
                          : null}
                      </span>
                    ) : null}
                    {source.addedAt !== null &&
                    source.addedAt > (seenAt ?? '') ? (
                      <span className="shrink-0 font-mono text-xs">新規</span>
                    ) : null}
                    <Button
                      aria-label={`資料「${source.title}」を削除`}
                      className="-my-1"
                      disabled={isPending}
                      onClick={() => {
                        onDeleteSource(source.id)
                      }}
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      ×
                    </Button>
                  </div>
                  <p
                    className="truncate font-mono text-xs text-muted-foreground"
                    role={isPending ? 'status' : undefined}
                  >
                    {details.join(' · ')}
                  </p>

                  {isUnfetchedSource(source) && !isPending ? (
                    <div className="mt-1 flex flex-col items-start gap-2">
                      <Button
                        onClick={() => {
                          onPasteTarget(pasting ? null : source.id)
                        }}
                        size="xs"
                        type="button"
                        variant="outline"
                      >
                        {pasting
                          ? '貼り付け欄を閉じる'
                          : '本文を貼り付けて登録'}
                      </Button>
                      {pasting ? (
                        <div className="flex w-full flex-col gap-2">
                          <Textarea
                            aria-label="資料本文"
                            onChange={(event) => {
                              onPastedBodyChange(event.currentTarget.value)
                            }}
                            placeholder="資料の本文を貼り付け"
                            value={pastedBody}
                          />
                          <Button
                            className="self-start"
                            disabled={pastedBody.trim().length === 0}
                            onClick={() => {
                              onSavePastedBody(source)
                            }}
                            size="sm"
                            type="button"
                          >
                            本文を登録
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </List>
        </>
      )}
    </section>
  )
}
