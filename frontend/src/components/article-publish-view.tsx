import { Button } from '@fohte/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@fohte/ui/select'
import { Textarea } from '@fohte/ui/textarea'
import { useEffect, useId, useRef, useState } from 'react'

import {
  formatArticleFileUpdatedAt,
  formatPublishedArticleDate,
  frontmatterWithLockedDateLine,
} from '#article/article-publish-content'
import {
  getArticleExportTargetState,
  hasArticleFrontmatterTemplateValue,
} from '#article/export'
import { ArticlePublishDiffView } from '#components/article-publish-diff-view'
import { ArticlePublishPreviewAction } from '#components/article-publish-preview-action'
import { ArticlePublishSlug } from '#components/article-publish-slug'
import type {
  ArticleFileResponse,
  ArticlePreview,
  ExportDestination,
} from '#lib/article-export-api'
import type { ArticleFileSyncChangedLine } from '#lib/article-file-sync-diff-lines'

export type ArticlePublishViewProps = {
  destinations: ExportDestination[]
  selectedDestinationId?: string | undefined
  destinationSelectionOpen?: boolean | undefined
  destinationUnavailable?: boolean | undefined
  slug: string
  publishedSlug?: boolean | undefined
  frontmatter: string
  templateFrontmatter?: string | undefined
  targetFrontmatter: string
  response?: ArticleFileResponse | undefined
  changeLines: ArticleFileSyncChangedLine[]
  hasChanges?: boolean | undefined
  remoteStatus: 'idle' | 'checking' | 'ready' | 'failed'
  initialCheck?: boolean | undefined
  checkError?: string | undefined
  actionBusy?: boolean | undefined
  actionError?: string | undefined
  bodyError?: string | undefined
  canPublish?: boolean | undefined
  contentOpen?: boolean | undefined
  preview?: ArticlePreview | undefined
  onDestinationChange: (destinationId: string) => void
  onSlugChange: (slug: string | undefined) => boolean
  onFrontmatterChange: (frontmatter: string) => void
  onRetry: () => void
  onContentOpenChange: (open: boolean) => void
  onPublish: () => void
}

export function ArticlePublishView({
  destinations,
  selectedDestinationId,
  destinationSelectionOpen = false,
  destinationUnavailable = false,
  slug,
  publishedSlug = false,
  frontmatter,
  templateFrontmatter,
  targetFrontmatter,
  response,
  changeLines,
  hasChanges,
  remoteStatus,
  initialCheck = false,
  checkError,
  actionBusy = false,
  actionError,
  bodyError,
  canPublish = false,
  contentOpen = false,
  preview,
  onDestinationChange,
  onSlugChange,
  onFrontmatterChange,
  onRetry,
  onContentOpenChange,
  onPublish,
}: ArticlePublishViewProps) {
  const [slugEditing, setSlugEditing] = useState(slug === '')
  const [destinationSelectorOpen, setDestinationSelectorOpen] = useState(
    destinationSelectionOpen,
  )
  const restoreDestinationFocus = useRef(false)
  const destinationChangeButtonRef = useRef<HTMLButtonElement>(null)
  const frontmatterInputId = useId()
  const dateErrorId = `${frontmatterInputId}-date-error`
  const templateNoteId = `${frontmatterInputId}-template-note`
  const selectedDestination = destinations.find(
    ({ id }) => id === selectedDestinationId,
  )
  const exportTargetState = getArticleExportTargetState(
    selectedDestination?.path_template ?? '',
    slug,
    targetFrontmatter,
  )
  const dateUnavailable = exportTargetState.dateIssue === 'missing'
  const slugUnavailable = exportTargetState.slugIssue !== undefined
  const hasTitleTemplate = hasArticleFrontmatterTemplateValue(
    templateFrontmatter ?? frontmatter,
    'title',
  )
  const hasDateTemplate = hasArticleFrontmatterTemplateValue(
    templateFrontmatter ?? frontmatter,
    'date',
  )
  const frontmatterDescription = [
    hasTitleTemplate || hasDateTemplate ? templateNoteId : undefined,
    dateUnavailable ? dateErrorId : undefined,
  ]
    .filter((id) => id !== undefined)
    .join(' ')
  const pull = response?.pull_request ?? undefined
  const publishedDate =
    response?.published === null || response?.published === undefined
      ? undefined
      : response.published.date
  const publishedMessage =
    remoteStatus !== 'ready' || response === undefined
      ? undefined
      : response.published === null
        ? 'この記事はまだ公開していません。'
        : response.published.date === null
          ? undefined
          : formatPublishedArticleDate(response.published.date)
  const lockedDateLine =
    publishedDate === null || publishedDate === undefined
      ? undefined
      : `date: ${publishedDate}`
  const pullLabel =
    pull?.state === 'open' ? `PR #${String(pull.number)}` : undefined
  const updatedAt = formatArticleFileUpdatedAt(response?.updated_at ?? null)
  const sameOpenPull =
    remoteStatus === 'ready' && hasChanges === false && pull?.state === 'open'
      ? pull
      : undefined
  const sameMergedPull =
    remoteStatus === 'ready' && hasChanges === false && pull?.state === 'merged'
      ? pull
      : undefined
  const noPullAndNoChanges =
    remoteStatus === 'ready' && hasChanges === false && pull === undefined
  const isDifferent = remoteStatus === 'ready' && hasChanges === true
  const showPrIntroduction =
    sameOpenPull === undefined && sameMergedPull === undefined
  const showInvalidPublishAction =
    remoteStatus !== 'checking' && (slugUnavailable || dateUnavailable)
  const showDetails =
    isDifferent ||
    (contentOpen &&
      (sameOpenPull !== undefined || sameMergedPull !== undefined)) ||
    noPullAndNoChanges ||
    (remoteStatus === 'ready' && hasChanges === undefined) ||
    ((remoteStatus === 'checking' || remoteStatus === 'failed') &&
      !initialCheck) ||
    remoteStatus === 'idle'

  useEffect(() => {
    if (!destinationSelectorOpen && restoreDestinationFocus.current) {
      const button = destinationChangeButtonRef.current
      if (button === null) return
      restoreDestinationFocus.current = false
      button.focus()
    }
  }, [destinationSelectorOpen, remoteStatus, selectedDestinationId])

  if (
    initialCheck &&
    selectedDestinationId !== undefined &&
    bodyError === undefined &&
    (remoteStatus === 'idle' || remoteStatus === 'checking')
  ) {
    return (
      <section aria-label="PR" className="flex flex-col gap-5">
        <p
          className="text-sm leading-relaxed text-muted-foreground-strong"
          role="status"
        >
          公開先と本文を比べています…
        </p>
      </section>
    )
  }

  if (initialCheck && remoteStatus === 'failed') {
    return (
      <section aria-label="PR" className="flex flex-col items-start gap-3">
        <CheckFailure message={checkError} onRetry={onRetry} />
      </section>
    )
  }

  return (
    <>
      {publishedMessage === undefined ? null : (
        <p className="text-sm leading-relaxed text-muted-foreground-strong">
          {publishedMessage}
        </p>
      )}
      <section aria-label="PR" className="flex flex-col gap-5">
        <div className="flex gap-3 md:gap-4">
          <span
            aria-hidden="true"
            className={`flex size-6 shrink-0 items-center justify-center border font-mono text-xs font-bold ${sameOpenPull !== undefined || sameMergedPull !== undefined ? 'border-muted-foreground-strong text-foreground' : 'border-foreground bg-foreground text-background'}`}
          >
            {sameOpenPull !== undefined || sameMergedPull !== undefined
              ? '✓'
              : '1'}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-3.5">
            <div className="flex flex-col gap-1">
              <h2 className="text-base font-bold leading-6">PR</h2>
              {showPrIntroduction ? (
                <p className="text-sm leading-relaxed text-muted-foreground-strong">
                  記事の PR を GitHub
                  に作り、更新します。読者にはまだ見えません。
                </p>
              ) : null}
            </div>

            {sameOpenPull !== undefined ? (
              <p className="text-sm leading-relaxed text-muted-foreground-strong">
                <PullLink number={sameOpenPull.number} url={sameOpenPull.url} />
                {' は本文と同じ内容です'}
                {updatedAt === undefined ? '' : ` (${updatedAt} に更新)`}。{' '}
                <button
                  className="whitespace-nowrap text-muted-foreground-strong underline underline-offset-4"
                  onClick={() => {
                    onContentOpenChange(!contentOpen)
                  }}
                  type="button"
                >
                  {contentOpen ? '内容を閉じる' : '内容を見る'}
                </button>
              </p>
            ) : null}

            {sameMergedPull !== undefined ? (
              <p className="text-sm leading-relaxed text-muted-foreground-strong">
                <PullLink
                  number={sameMergedPull.number}
                  url={sameMergedPull.url}
                />{' '}
                をマージしました。
              </p>
            ) : null}

            {showDetails ? (
              <dl
                className="grid min-w-0 gap-x-4 gap-y-2 text-xs leading-relaxed text-muted-foreground-strong md:gap-x-4"
                style={{ gridTemplateColumns: 'max-content minmax(0, 1fr)' }}
              >
                <dt className="pt-1">公開先</dt>
                <dd className="min-w-0 font-mono text-foreground">
                  {selectedDestination !== undefined &&
                  !destinationSelectorOpen ? (
                    <div className="flex min-h-7 min-w-0 items-center gap-3">
                      <span className="min-w-0 wrap-anywhere">
                        {selectedDestination.repository} ·{' '}
                        {selectedDestination.base_branch}
                      </span>
                      <button
                        className="shrink-0 cursor-pointer whitespace-nowrap text-xs text-muted-foreground-strong underline underline-offset-4 disabled:cursor-not-allowed"
                        disabled={actionBusy}
                        onClick={() => {
                          setDestinationSelectorOpen(true)
                        }}
                        ref={destinationChangeButtonRef}
                        type="button"
                      >
                        変更
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col gap-1">
                      <Select
                        disabled={actionBusy || destinations.length === 0}
                        onOpenChange={(open) => {
                          if (!open && selectedDestinationId !== undefined) {
                            restoreDestinationFocus.current = true
                          }
                          setDestinationSelectorOpen(open)
                        }}
                        onValueChange={(value) => {
                          if (value === null) return
                          restoreDestinationFocus.current = true
                          setDestinationSelectorOpen(false)
                          onDestinationChange(value)
                        }}
                        open={destinationSelectorOpen}
                        value={selectedDestinationId ?? null}
                      >
                        <SelectTrigger
                          aria-label="公開先"
                          className="h-8 w-fit min-w-48"
                        >
                          <SelectValue placeholder="公開先を選択" />
                        </SelectTrigger>
                        <SelectContent>
                          {destinations.map(({ id }) => (
                            <SelectItem key={id} value={id}>
                              {id}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {destinationUnavailable ? (
                        <p className="text-xs text-foreground" role="status">
                          保存済みの公開先は利用できません。公開先を選び直してください。
                        </p>
                      ) : null}
                    </div>
                  )}
                </dd>

                <ArticlePublishSlug
                  disabled={actionBusy}
                  editing={slugEditing}
                  frontmatter={targetFrontmatter}
                  published={publishedSlug}
                  onEditingChange={setSlugEditing}
                  onSlugChange={onSlugChange}
                  pathTemplate={selectedDestination?.path_template ?? ''}
                  slug={slug}
                />

                <dt className="pt-1">
                  <label htmlFor={frontmatterInputId}>frontmatter</label>
                </dt>
                <dd className="min-w-0">
                  <Textarea
                    aria-describedby={
                      frontmatterDescription.length > 0
                        ? frontmatterDescription
                        : undefined
                    }
                    aria-invalid={dateUnavailable}
                    className="min-h-25 resize-y border-border bg-card px-2.5 py-1.5 font-mono text-xs leading-relaxed font-normal text-foreground not-focus-visible:aria-invalid:ring-0"
                    disabled={actionBusy}
                    id={frontmatterInputId}
                    onChange={(event) => {
                      const textarea = event.currentTarget
                      const proposed = textarea.value
                      const next = frontmatterWithLockedDateLine(
                        proposed,
                        lockedDateLine,
                      )
                      const selection =
                        lockedDateLine !== undefined
                          ? lockedDateSelection(
                              proposed,
                              next,
                              textarea.selectionStart,
                              lockedDateLine,
                            )
                          : textarea.selectionStart
                      onFrontmatterChange(next)
                      if (next !== proposed) {
                        requestAnimationFrame(() => {
                          textarea.setSelectionRange(selection, selection)
                        })
                      }
                    }}
                    rows={4}
                    style={
                      dateUnavailable ? { borderColor: '#ef4444' } : undefined
                    }
                    value={frontmatter}
                  />
                  {lockedDateLine !== undefined ? (
                    <p className="mt-1 text-xs leading-relaxed font-normal text-muted-foreground-strong">
                      date は初回の公開日時のまま変えられません
                    </p>
                  ) : null}
                  {hasDateTemplate ? (
                    <p
                      className="text-xs leading-relaxed font-normal text-muted-foreground-strong"
                      id={templateNoteId}
                    >
                      <span className="font-mono">{'{{ title }}'}</span> と{' '}
                      <span className="font-mono">{'{{ date }}'}</span>{' '}
                      は、書き出すときに記事のタイトルと日付に変わります。
                    </p>
                  ) : hasTitleTemplate ? (
                    <p
                      className="text-xs leading-relaxed font-normal text-muted-foreground-strong"
                      id={templateNoteId}
                    >
                      <span className="font-mono">{'{{ title }}'}</span>{' '}
                      は、書き出すときに記事のタイトルに変わります。
                    </p>
                  ) : null}
                  {dateUnavailable ? (
                    <p
                      className="mt-1 text-xs leading-relaxed text-foreground"
                      id={dateErrorId}
                      role="alert"
                    >
                      <span className="font-mono text-destructive">!</span> date
                      を 2026-11-06
                      の形にしてください。ファイル名の日付に使います。
                    </p>
                  ) : null}
                </dd>
              </dl>
            ) : null}

            {remoteStatus === 'checking' && !initialCheck ? (
              <p
                className="text-sm leading-relaxed text-muted-foreground-strong"
                role="status"
              >
                公開先と本文を比べています…
              </p>
            ) : null}

            {remoteStatus === 'failed' && !initialCheck ? (
              <CheckFailure message={checkError} onRetry={onRetry} />
            ) : null}

            {bodyError !== undefined || actionError !== undefined ? (
              <p
                aria-live="assertive"
                className="text-sm text-destructive"
                role="alert"
              >
                {bodyError ?? actionError}
              </p>
            ) : null}

            {isDifferent && changeLines.length > 0 ? (
              <ArticlePublishDiffView lines={changeLines} />
            ) : null}

            {actionBusy ? (
              <p className="text-sm text-muted-foreground-strong" role="status">
                {pullLabel === undefined
                  ? 'PR を作成しています…'
                  : `${pullLabel} を更新しています…`}
              </p>
            ) : null}

            {contentOpen && sameOpenPull !== undefined ? (
              <p className="text-sm leading-relaxed text-muted-foreground-strong">
                ここを変えると、もう一度 PR の更新が必要になります。
              </p>
            ) : null}

            {isDifferent ||
            showInvalidPublishAction ||
            sameOpenPull !== undefined ? (
              <div className="flex w-full flex-col items-stretch gap-3 md:w-auto md:flex-row md:flex-wrap md:items-start">
                {isDifferent || showInvalidPublishAction ? (
                  <Button
                    disabled={
                      actionBusy ||
                      slugEditing ||
                      slugUnavailable ||
                      dateUnavailable ||
                      !canPublish
                    }
                    className="article-publish-action-text h-12 w-full md:article-publish-action-text-desktop md:h-9 md:w-auto"
                    onClick={onPublish}
                    type="button"
                    variant="solid"
                  >
                    {pullLabel === undefined
                      ? 'PR を作成'
                      : `${pullLabel} を更新`}
                  </Button>
                ) : null}
                <ArticlePublishPreviewAction preview={preview} />
              </div>
            ) : null}

            {isDifferent && preview?.status === 'ready' ? (
              <p className="text-sm leading-relaxed text-muted-foreground-strong">
                preview は、いま PR に入っている内容です。
              </p>
            ) : null}
          </div>
        </div>
      </section>
    </>
  )
}

function PullLink({ number, url }: { number: number; url: string }) {
  return (
    <a
      className="font-mono text-destructive underline-offset-4 hover:underline"
      href={url}
      rel="noreferrer"
      target="_blank"
    >
      PR #{String(number)}
    </a>
  )
}

function CheckFailure({
  message,
  onRetry,
}: {
  message: string | undefined
  onRetry: () => void
}) {
  return (
    <>
      <div className="border border-foreground px-3.5 py-3 text-sm leading-relaxed">
        <p role="alert">
          <span className="font-mono text-destructive">!</span>{' '}
          {message ?? '公開先を確認できませんでした。'}
        </p>
      </div>
      <Button
        className="self-start"
        onClick={onRetry}
        type="button"
        variant="outline"
      >
        もう一度確認する
      </Button>
    </>
  )
}

function lockedDateSelection(
  proposed: string,
  restored: string,
  selectionStart: number,
  dateLine: string,
): number {
  const proposedLines = proposed.split('\n')
  const restoredLines = restored.split('\n')
  const proposedIndex = proposedLines.findIndex((line) => /^date:/.test(line))
  const restoredIndex = restoredLines.findIndex((line) => /^date:/.test(line))
  if (proposedIndex < 0 || restoredIndex < 0) return selectionStart
  const lineStart = proposedLines
    .slice(0, proposedIndex)
    .reduce((length, line) => length + line.length + 1, 0)
  const proposedLine = proposedLines[proposedIndex] ?? ''
  if (
    selectionStart >= lineStart &&
    selectionStart <= lineStart + proposedLine.length
  )
    return lineStart + dateLine.length
  if (lineStart < selectionStart)
    return Math.max(0, selectionStart + dateLine.length - proposedLine.length)
  return selectionStart
}
