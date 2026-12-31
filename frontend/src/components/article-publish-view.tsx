import { Button } from '@fohte/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@fohte/ui/select'
import { Textarea } from '@fohte/ui/textarea'
import { useId, useState } from 'react'

import { formatArticleFileUpdatedAt } from '#article/article-publish-content'
import {
  getArticleExportTargetState,
  hasArticleFrontmatterTemplateValue,
} from '#article/export'
import { ArticlePublishDiffView } from '#components/article-publish-diff-view'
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
  frontmatter: string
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
  frontmatter,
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
  const [destinationEditing, setDestinationEditing] = useState(
    selectedDestinationId === undefined || destinationSelectionOpen,
  )
  const [destinationSelectorOpen, setDestinationSelectorOpen] = useState(
    destinationSelectionOpen,
  )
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
    frontmatter,
    'title',
  )
  const hasDateTemplate = hasArticleFrontmatterTemplateValue(
    frontmatter,
    'date',
  )
  const frontmatterDescription = [
    hasTitleTemplate || hasDateTemplate ? templateNoteId : undefined,
    dateUnavailable ? dateErrorId : undefined,
  ]
    .filter((id) => id !== undefined)
    .join(' ')
  const pull = response?.pull_request ?? undefined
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
  const showInvalidPublishAction =
    remoteStatus === 'idle' && (slugUnavailable || dateUnavailable)
  const showDetails =
    isDifferent ||
    (contentOpen &&
      (sameOpenPull !== undefined || sameMergedPull !== undefined)) ||
    noPullAndNoChanges ||
    (remoteStatus === 'ready' && hasChanges === undefined) ||
    ((remoteStatus === 'checking' || remoteStatus === 'failed') &&
      !initialCheck) ||
    remoteStatus === 'idle'

  if (initialCheck && remoteStatus === 'checking') {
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
    <section aria-label="PR" className="flex flex-col gap-5">
      <div className="flex gap-4 md:gap-4">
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
            {isDifferent ? (
              <p className="text-sm leading-relaxed text-muted-foreground-strong">
                記事の PR を GitHub に作り、更新します。読者にはまだ見えません。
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
                {selectedDestination !== undefined && !destinationEditing ? (
                  <div className="flex min-h-7 min-w-0 items-center gap-3">
                    <span className="min-w-0 wrap-anywhere">
                      {selectedDestination.repository} ·{' '}
                      {selectedDestination.base_branch}
                    </span>
                    <button
                      className="shrink-0 cursor-pointer whitespace-nowrap text-xs text-muted-foreground-strong underline underline-offset-4 disabled:cursor-not-allowed"
                      disabled={actionBusy}
                      onClick={() => {
                        setDestinationEditing(true)
                        setDestinationSelectorOpen(true)
                      }}
                      type="button"
                    >
                      変更
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-3">
                      <Select
                        disabled={actionBusy || destinations.length === 0}
                        onOpenChange={(open) => {
                          setDestinationSelectorOpen(open)
                          if (!open && selectedDestination !== undefined) {
                            setDestinationEditing(false)
                          }
                        }}
                        onValueChange={(value) => {
                          if (value === null) return
                          setDestinationSelectorOpen(false)
                          setDestinationEditing(false)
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
                    </div>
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
                  aria-describedby={frontmatterDescription || undefined}
                  aria-invalid={dateUnavailable}
                  className="min-h-25 resize-y border-border bg-card px-2.5 py-1.5 font-mono text-xs leading-relaxed font-normal text-foreground not-focus-visible:aria-invalid:ring-0"
                  disabled={actionBusy}
                  id={frontmatterInputId}
                  onChange={(event) => {
                    onFrontmatterChange(event.currentTarget.value)
                  }}
                  rows={4}
                  style={
                    dateUnavailable ? { borderColor: '#ef4444' } : undefined
                  }
                  value={frontmatter}
                />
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
            <div className="flex w-full flex-col items-stretch gap-3 md:w-auto md:flex-row md:flex-wrap md:items-center">
              {isDifferent || showInvalidPublishAction ? (
                <Button
                  disabled={
                    actionBusy ||
                    slugEditing ||
                    slugUnavailable ||
                    dateUnavailable ||
                    !canPublish
                  }
                  className="h-12 w-full md:h-9 md:w-auto"
                  onClick={onPublish}
                  style={{ fontSize: 15 }}
                  type="button"
                  variant="solid"
                >
                  {pullLabel === undefined
                    ? 'PR を作成'
                    : `${pullLabel} を更新`}
                </Button>
              ) : null}
              <PreviewAction preview={preview} />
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

function PreviewAction({ preview }: { preview: ArticlePreview | undefined }) {
  if (preview === undefined) return null
  if (preview.status === 'building') {
    return (
      <div className="flex flex-col gap-1.5">
        <Button
          className="h-12 w-full md:h-9 md:w-auto"
          disabled
          style={{ fontSize: 15 }}
          type="button"
          variant="outline"
        >
          ◐ preview を作成中
        </Button>
        <p className="text-sm leading-relaxed text-muted-foreground-strong">
          1 分ほどかかります。
        </p>
      </div>
    )
  }
  if (preview.status === 'ready') {
    return (
      <a
        className="inline-flex h-12 w-full items-center justify-center border border-muted-foreground-strong px-4 text-foreground hover:bg-muted md:h-9 md:w-auto"
        href={preview.url}
        rel="noreferrer"
        style={{ fontSize: 15 }}
        target="_blank"
      >
        preview を開く ↗
      </a>
    )
  }
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-sm leading-relaxed text-foreground" role="status">
        <span className="font-mono text-destructive">!</span> preview
        を作れませんでした。
      </p>
      {preview.log_url === null ? null : (
        <a
          className="inline-flex h-12 w-full items-center justify-center border border-muted-foreground-strong px-4 text-foreground hover:bg-muted md:h-9 md:w-auto"
          href={preview.log_url}
          rel="noreferrer"
          style={{ fontSize: 15 }}
          target="_blank"
        >
          CI のログを見る ↗
        </a>
      )}
    </div>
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
