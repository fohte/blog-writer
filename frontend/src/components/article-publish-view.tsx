import { Button } from '@fohte/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@fohte/ui/select'
import { useEffect, useRef, useState } from 'react'

import {
  formatArticleFileUpdatedAt,
  formatPublishedArticleDate,
} from '#article/article-publish-content'
import { getArticleExportTargetState } from '#article/export'
import { ArticlePublishDiffView } from '#components/article-publish-diff-view'
import { ArticlePublishFrontmatter } from '#components/article-publish-frontmatter'
import { ArticlePublishOgpImage } from '#components/article-publish-ogp-image'
import { ArticlePublishPreviewAction } from '#components/article-publish-preview-action'
import { ArticlePublishSlug } from '#components/article-publish-slug'
import type { ArticlePreviewOgpState } from '#hooks/use-article-preview-ogp'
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
  lockedDateLine?: string | undefined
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
  previewOgpState?: ArticlePreviewOgpState | undefined
  onPreviewOgpRetry: () => void
  onPreviewOgpImageLoad: (imageUrl: string) => void
  onPreviewOgpImageError: (imageUrl: string) => void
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
  lockedDateLine,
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
  previewOgpState,
  onPreviewOgpRetry,
  onPreviewOgpImageLoad,
  onPreviewOgpImageError,
  onDestinationChange,
  onSlugChange,
  onFrontmatterChange,
  onRetry,
  onContentOpenChange,
  onPublish,
}: ArticlePublishViewProps) {
  const [slugEditing, setSlugEditing] = useState(slug === '')
  const isSlugEditing = slugEditing && !publishedSlug
  const [destinationSelectorOpen, setDestinationSelectorOpen] = useState(
    destinationSelectionOpen,
  )
  const restoreDestinationFocus = useRef(false)
  const destinationChangeButtonRef = useRef<HTMLButtonElement>(null)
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
  const pull = response?.pull_request ?? undefined
  const publishedMessage =
    remoteStatus !== 'ready' || response === undefined
      ? undefined
      : response.published === null
        ? 'この記事はまだ公開していません。'
        : response.published.date === null
          ? undefined
          : formatPublishedArticleDate(response.published.date)
  const articleIsPublished =
    response?.published !== undefined && response.published !== null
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
    if (publishedSlug) setSlugEditing(false)
  }, [publishedSlug])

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
    (remoteStatus === 'idle' ||
      remoteStatus === 'checking' ||
      remoteStatus === 'ready')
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
        <p className="text-sm leading-relaxed text-muted-foreground-strong [h1+&]:-mt-4.5">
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
                      {articleIsPublished ? null : (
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
                      )}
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
                  editing={isSlugEditing}
                  frontmatter={targetFrontmatter}
                  published={publishedSlug}
                  onEditingChange={setSlugEditing}
                  onSlugChange={onSlugChange}
                  pathTemplate={selectedDestination?.path_template ?? ''}
                  slug={slug}
                />

                <ArticlePublishFrontmatter
                  dateUnavailable={dateUnavailable}
                  disabled={actionBusy}
                  frontmatter={frontmatter}
                  lockedDateLine={lockedDateLine}
                  onChange={onFrontmatterChange}
                  templateFrontmatter={templateFrontmatter}
                />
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
                      isSlugEditing ||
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
                preview と OG 画像は、いま PR に入っている内容です。
              </p>
            ) : null}
            <ArticlePublishOgpImage
              onRetry={onPreviewOgpRetry}
              preview={preview}
              state={previewOgpState}
              onImageLoad={onPreviewOgpImageLoad}
              onImageError={onPreviewOgpImageError}
            />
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
