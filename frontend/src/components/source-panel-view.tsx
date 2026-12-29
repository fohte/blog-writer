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
import {
  getSourceLocation,
  getSourceState,
  isSourceOpenable,
  sourceImportingLabel,
} from '#research/source-format'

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
      source.id === selectedSourceId && isSourceOpenable(source.status),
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
        selectedSource
          ? 'flex h-full min-h-0 flex-col'
          : 'flex flex-col gap-2.5 pt-3.5'
      }
      onDragOver={onDragOver}
      onDrop={onDrop}
      onPaste={onPaste}
      tabIndex={0}
    >
      {error === undefined ? null : (
        <p className={isMobile ? 'px-4.5' : 'px-3.5'} role="alert">
          {error}
        </p>
      )}

      {selectedSource ? (
        <SourceDetailView
          bodyState={bodyState}
          editedEvidenceCount={
            countEvidence(evidence, selectedSource.id).edited
          }
          findings={findings.filter(
            (finding) => finding.sourceId === selectedSource.id,
          )}
          isMobile={isMobile}
          onBack={onBackToSources}
          onClose={onClosePanel}
          onRetry={onRetryBody}
          source={selectedSource}
        />
      ) : (
        <>
          <h2 className="sr-only" id="source-panel-heading">
            資料
          </h2>

          <form
            className={isMobile ? 'flex gap-2 px-4.5' : 'flex gap-2 px-3.5'}
            onSubmit={submitUrl}
          >
            <Input
              aria-label="URL を追加"
              className={isMobile ? 'h-11 min-w-0 flex-1' : 'min-w-0 flex-1'}
              name="url"
              placeholder="URL を貼って追加"
            />
            <Button
              className={isMobile ? 'h-11' : undefined}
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
            <p
              className={
                isMobile
                  ? 'px-4.5 py-3 source-phone-detail-text text-muted-foreground-strong'
                  : 'px-3.5 py-3 source-detail-text text-muted-foreground-strong'
              }
            >
              資料はありません。URL やファイルを追加すると、本文を保存します。
            </p>
          ) : null}

          <List aria-label="資料一覧">
            {pending
              .filter(({ id }) => !sources.some((source) => source.id === id))
              .map((item) => (
                <div
                  className={
                    isMobile
                      ? 'ml-4.5 flex flex-col gap-0.5 border-b border-border py-3 pr-4.5 source-phone-row-text last:border-b-0'
                      : 'mx-1.5 flex flex-col gap-0.5 border-b border-border px-2 py-2.5 source-row-text last:border-b-0'
                  }
                  key={item.id}
                  role="listitem"
                >
                  <span className="truncate font-semibold text-muted-foreground-strong">
                    {item.label}
                  </span>
                  <p
                    className="font-mono source-meta-text text-muted-foreground-strong"
                    role="status"
                  >
                    {sourceImportingLabel}
                  </p>
                </div>
              ))}
            {sources.map((source) => {
              const counts = countEvidence(evidence, source.id)
              const isPending = pending.some((item) => item.id === source.id)
              const openable = isSourceOpenable(source.status)
              const pasting = pasteTargetId === source.id
              const isNew =
                source.addedAt !== null && source.addedAt > (seenAt ?? '')
              const canPaste = isUnfetchedSource(source) && !isPending
              const evidenceLabel =
                counts.total > 0
                  ? `根拠 ${counts.total.toString()}${counts.needsReview > 0 ? ` · 要確認 ${counts.needsReview.toString()}` : ''}`
                  : undefined
              const details = [
                getSourceLocation(source),
                getSourceState(source, isPending),
                ...(counts.edited > 0
                  ? [`確認後に編集 ${counts.edited.toString()}`]
                  : []),
              ]
              const rowContent = (
                <>
                  <span
                    className={
                      isMobile
                        ? 'block w-full min-w-0 truncate font-semibold'
                        : 'flex w-full min-w-0 items-start gap-2'
                    }
                  >
                    <span className="block min-w-0 flex-1 truncate font-semibold">
                      {source.title}
                    </span>
                    {!isMobile && evidenceLabel !== undefined ? (
                      <span className="shrink-0 font-mono source-meta-text text-muted-foreground-strong">
                        {evidenceLabel}
                      </span>
                    ) : null}
                    {!isMobile && isNew ? (
                      <span className="shrink-0 font-mono source-meta-text text-foreground">
                        新規
                      </span>
                    ) : null}
                  </span>{' '}
                  <span
                    className={
                      isMobile
                        ? 'w-full break-words font-mono source-meta-text text-muted-foreground-strong'
                        : 'font-mono source-meta-text text-muted-foreground-strong'
                    }
                    role={isPending ? 'status' : undefined}
                  >
                    {details.join(' · ')}
                    {isMobile && isNew ? (
                      <>
                        <span>{' · '}</span>
                        <span className="text-foreground">新規</span>
                      </>
                    ) : null}
                  </span>
                  {isMobile && evidenceLabel !== undefined ? (
                    <>
                      {' '}
                      <span className="font-mono source-meta-text text-muted-foreground-strong">
                        {evidenceLabel}
                      </span>
                    </>
                  ) : null}
                </>
              )
              const rowContentClassName = isMobile
                ? `flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left source-phone-row-text ${canPaste ? 'pt-3' : 'py-3'}`
                : 'flex min-w-0 flex-1 flex-col items-start gap-0.5 px-2 py-2.5 text-left source-row-text'
              return (
                <div
                  className={
                    isMobile
                      ? 'ml-4.5 border-b border-border last:border-b-0'
                      : 'mx-1.5 border-b border-border last:border-b-0'
                  }
                  key={source.id}
                  role="listitem"
                >
                  <div
                    className={
                      isMobile
                        ? `flex ${openable ? 'items-center' : 'items-start'}`
                        : 'flex items-start'
                    }
                  >
                    {openable ? (
                      <button
                        className={rowContentClassName}
                        onClick={() => {
                          onSelectSource(source.id)
                        }}
                        type="button"
                      >
                        {rowContent}
                      </button>
                    ) : (
                      <div className={rowContentClassName}>{rowContent}</div>
                    )}
                    <Button
                      aria-label={`資料「${source.title}」を削除`}
                      className={
                        isMobile
                          ? `h-11 w-12 shrink-0 text-muted-foreground-strong ${openable ? '' : 'mt-2'}`
                          : 'mr-2 mt-2 h-6 w-6 shrink-0 text-muted-foreground-strong'
                      }
                      disabled={isPending}
                      onClick={() => {
                        onDeleteSource(source.id)
                      }}
                      size={isMobile ? 'icon' : 'icon-xs'}
                      type="button"
                      variant="ghost"
                    >
                      ×
                    </Button>
                  </div>
                  {canPaste ? (
                    <div
                      className={
                        isMobile
                          ? 'mb-3 mt-0.5 flex flex-col items-start pr-4.5'
                          : 'mb-2 ml-2 flex flex-col items-start gap-2'
                      }
                    >
                      <Button
                        className={
                          isMobile ? 'mt-1.5 h-11 px-3.5 text-sm' : undefined
                        }
                        onClick={() => {
                          onPasteTarget(pasting ? null : source.id)
                        }}
                        size={isMobile ? 'sm' : 'xs'}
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
