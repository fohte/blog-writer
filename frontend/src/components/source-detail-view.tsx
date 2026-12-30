import { Button } from '@fohte/ui/button'
import { List } from '@fohte/ui/list'
import { memo } from 'react'

import type { Finding, Source } from '#article/index'
import { ResearchSourceCard } from '#components/research-source-card'
import { getSourceLocation, getSourceState } from '#research/source-format'

export type SourceDetailBodyState =
  | { kind: 'loading' }
  | { kind: 'offline' }
  | { kind: 'error' }
  | { kind: 'loaded'; body: string }

type SourceDetailViewProps = {
  source: Source
  findings: Finding[]
  editedEvidenceCount: number
  bodyState: SourceDetailBodyState
  isMobile: boolean
  onBack: () => void
  onClose: () => void
  onRetry: () => void
}

const LoadedBody = memo(function LoadedBody({ body }: { body: string }) {
  return (
    <div className="whitespace-pre-wrap break-words">
      {body.split(/(?<=\n)/u).map((line, index) => {
        const content = line.endsWith('\n') ? line.slice(0, -1) : line
        const ending = line.slice(content.length)
        const marked = /^(#{1,6} |- )([\s\S]*)$/u.exec(content)

        if (marked === null) return <span key={index}>{line}</span>

        const marker = marked[1] ?? ''
        const text = marked[2] ?? ''
        const isHeading = marker.startsWith('#')
        return (
          <span key={index}>
            <span className="font-mono text-destructive">{marker}</span>
            {isHeading ? <strong>{text}</strong> : text}
            {ending}
          </span>
        )
      })}
    </div>
  )
})

function BodyState({
  state,
  onRetry,
}: {
  state: SourceDetailBodyState
  onRetry: () => void
}) {
  if (state.kind === 'loaded') return <LoadedBody body={state.body} />
  if (state.kind === 'loading') {
    return (
      <p className="text-muted-foreground-strong" role="status">
        本文を読み込んでいます…
      </p>
    )
  }
  if (state.kind === 'offline') {
    return (
      <p className="text-muted-foreground-strong" role="status">
        本文はつながってから読めます。
      </p>
    )
  }
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="flex gap-1.5" role="alert">
        <span className="font-mono text-destructive">!</span>
        本文を読み込めませんでした。
      </p>
      <Button onClick={onRetry} size="xs" type="button" variant="outline">
        もう一度読み込む
      </Button>
    </div>
  )
}

export function SourceDetailView({
  source,
  findings,
  editedEvidenceCount,
  bodyState,
  isMobile,
  onBack,
  onClose,
  onRetry,
}: SourceDetailViewProps) {
  const location = getSourceLocation(source)
  const state = getSourceState(source, false)

  return (
    <section
      aria-labelledby="source-detail-title"
      className={
        isMobile
          ? 'fixed inset-0 z-50 flex flex-col bg-background'
          : 'flex h-full min-h-0 flex-1 flex-col'
      }
    >
      <header
        className={
          isMobile
            ? `flex h-13 shrink-0 items-center ${source.url === null ? 'gap-2 ' : 'gap-0 '}border-b border-border px-2`
            : 'flex h-10 shrink-0 items-center border-b border-accent px-3.5 text-xs'
        }
      >
        <button
          aria-label={isMobile ? '資料一覧に戻る' : '一覧に戻る'}
          className={
            isMobile
              ? 'h-11 px-2.5 source-phone-header-action'
              : 'h-10 pr-3 text-xs'
          }
          onClick={onBack}
          type="button"
        >
          {isMobile ? '‹ 資料' : '‹ 一覧'}
        </button>
        {isMobile ? <span className="flex-1" /> : null}
        {source.url === null ? null : (
          <a
            className={
              isMobile
                ? 'flex h-11 shrink-0 items-center whitespace-nowrap px-2.5 text-sm text-primary'
                : 'ml-auto text-primary'
            }
            href={source.url}
            rel="noreferrer"
            target="_blank"
          >
            元のページを開く ↗
          </a>
        )}
        {isMobile ? (
          <button
            className="h-11 px-2.5 text-sm text-muted-foreground-strong"
            onClick={onClose}
            type="button"
          >
            閉じる
          </button>
        ) : null}
      </header>

      <div
        aria-label="資料の内容"
        className={
          isMobile
            ? 'min-h-0 flex-1 overflow-y-auto px-4.5 py-4'
            : 'min-h-0 flex-1 overflow-y-auto px-3.5 py-4'
        }
        role="region"
      >
        <div
          className={
            isMobile
              ? 'flex flex-col gap-4 source-phone-detail-text'
              : 'flex flex-col gap-3.5 source-detail-text'
          }
        >
          <div className="flex flex-col gap-0.5">
            <h2
              className={
                isMobile
                  ? 'source-phone-title font-bold'
                  : 'source-detail-title font-bold'
              }
              id="source-detail-title"
            >
              {source.title}
            </h2>
            <p className="font-mono source-meta-text text-muted-foreground-strong">
              {location} · {state}
              {editedEvidenceCount > 0
                ? ` · 確認後に編集 ${editedEvidenceCount.toString()}`
                : null}
            </p>
          </div>

          {source.summary.trim().length === 0 ? null : (
            <p className="whitespace-pre-wrap text-muted-foreground-strong">
              {source.summary}
            </p>
          )}

          {findings.length === 0 ? null : (
            <List aria-label={`${source.title}の要点`}>
              {findings.map((finding) => (
                <ResearchSourceCard
                  finding={finding}
                  key={finding.id}
                  source={source}
                />
              ))}
            </List>
          )}

          <div
            className={
              isMobile
                ? 'border-t border-border pt-4'
                : 'border-t border-border pt-3.5'
            }
          >
            <BodyState onRetry={onRetry} state={bodyState} />
          </div>
        </div>
      </div>
    </section>
  )
}
