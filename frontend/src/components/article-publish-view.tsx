import { Button } from '@fohte/ui/button'
import { useEffect, useRef, useState } from 'react'

import { isAwaitingPublishedRefresh } from '#article/article-publication'
import { getArticlePublishActionLabel } from '#article/article-publish-action-label'
import {
  formatArticleFileUpdatedAt,
  formatPublishedArticleDate,
} from '#article/article-publish-content'
import { getArticleExportTargetState } from '#article/export'
import { ArticlePublishCheckFailure } from '#components/article-publish-check-failure'
import { ArticlePublishDestinationDetails } from '#components/article-publish-destination-details'
import { ArticlePublishFeedback } from '#components/article-publish-feedback'
import { ArticlePublishMetadata } from '#components/article-publish-metadata'
import { ArticlePublishOgpImage } from '#components/article-publish-ogp-image'
import { ArticlePublishPrStatus } from '#components/article-publish-pr-status'
import { ArticlePublishPreviewAction } from '#components/article-publish-preview-action'
import { ArticlePublishPublication } from '#components/article-publish-publication'
import type { ArticlePublishViewProps } from '#components/article-publish-view.types'

export type { ArticlePublishViewProps }

const noopImportChoice = () => undefined
const noopImport = () => undefined
const noopImportToggle = () => undefined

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
  frontmatterValues,
  frontmatterIssue,
  targetFrontmatter,
  response,
  publication,
  publicationRequestPending = false,
  publicationRequestSlug,
  publicationRefreshPending = false,
  publicationRequestFailure,
  publicationRequestRejection,
  changeLines,
  hasChanges,
  remoteStatus,
  initialCheck = false,
  checkError,
  actionBusy = false,
  actionError,
  bodyError,
  canPublish = false,
  importChecking = false,
  importChanges = [],
  importBodyChanges = [],
  importChoices = {},
  importBodyChanged = false,
  importCompleted = false,
  importUndoAvailable = false,
  importCanApply = false,
  hasGithubImportChanges = false,
  importExpandedIds = [],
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
  onStartPublication,
  onImportChoice = noopImportChoice,
  onImport = noopImport,
  onImportUndo = noopImport,
  onImportToggleExpanded = noopImportToggle,
  onBackToArticle,
}: ArticlePublishViewProps) {
  const [slugEditing, setSlugEditing] = useState(slug === '')
  const [destinationSelectorOpen, setDestinationSelectorOpen] = useState(
    destinationSelectionOpen,
  )
  const restoreDestinationFocus = useRef(false)
  const destinationChangeButtonRef = useRef<HTMLButtonElement>(null)
  const isSlugEditing = slugEditing && !publishedSlug
  const selectedDestination = destinations.find(
    ({ id }) => id === selectedDestinationId,
  )
  const exportTargetState = getArticleExportTargetState(
    selectedDestination?.path_template ?? '',
    slug,
    targetFrontmatter,
  )
  const dateUnavailable = exportTargetState.dateIssue === 'missing'
  const metadataInvalid = frontmatterIssue !== undefined
  const slugUnavailable = exportTargetState.slugIssue !== undefined
  const pull = response?.pull_request ?? undefined
  const publicationAwaitingRefresh = isAwaitingPublishedRefresh(
    publication,
    publicationRefreshPending,
  )
  const publicationRunning =
    publication?.status === 'running' || publicationAwaitingRefresh
  const publishedMessage =
    response === undefined || (!publicationRunning && remoteStatus !== 'ready')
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
    !publicationRunning &&
    remoteStatus === 'ready' &&
    hasChanges === false &&
    pull?.state === 'open'
      ? pull
      : undefined
  const sameMergedPull =
    !publicationRunning &&
    remoteStatus === 'ready' &&
    hasChanges === false &&
    pull?.state === 'merged'
      ? pull
      : undefined
  const prStepComplete =
    publicationRunning ||
    sameOpenPull !== undefined ||
    sameMergedPull !== undefined ||
    (remoteStatus === 'ready' &&
      hasChanges === false &&
      articleIsPublished &&
      pull?.state !== 'open')
  const noPullAndNoChanges =
    remoteStatus === 'ready' && hasChanges === false && pull === undefined
  const isDifferent =
    !publicationRunning && remoteStatus === 'ready' && hasChanges === true
  const publishActionDisabled =
    actionBusy ||
    publicationRequestPending ||
    isSlugEditing ||
    slugUnavailable ||
    dateUnavailable ||
    metadataInvalid ||
    !canPublish
  const importNeedsDecision =
    !publicationRunning &&
    remoteStatus === 'ready' &&
    (importChecking || importChanges.length > 0)
  const importNoticeVisible =
    !publicationRunning && (importNeedsDecision || importCompleted)
  const pendingImport = importNoticeVisible && !importCompleted
  const showPrIntroduction =
    !publicationRunning &&
    !pendingImport &&
    (importCompleted ||
      (sameOpenPull === undefined && sameMergedPull === undefined))
  const showInvalidPublishAction =
    !publicationRunning &&
    remoteStatus !== 'checking' &&
    (slugUnavailable || dateUnavailable)
  const showDetails =
    !publicationRunning &&
    (pendingImport
      ? contentOpen
      : isDifferent ||
        (contentOpen &&
          (sameOpenPull !== undefined || sameMergedPull !== undefined)) ||
        noPullAndNoChanges ||
        (remoteStatus === 'ready' && hasChanges === undefined) ||
        ((remoteStatus === 'checking' || remoteStatus === 'failed') &&
          !initialCheck) ||
        remoteStatus === 'idle' ||
        importCompleted)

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
  }, [
    destinationSelectorOpen,
    initialCheck,
    remoteStatus,
    selectedDestinationId,
    showDetails,
  ])

  const feedbackProps: Parameters<typeof ArticlePublishFeedback>[0] = {
    bodyChanged: importBodyChanged,
    bodyChanges: importBodyChanges,
    contentOpen,
    canImport: importCanApply,
    canSkip: !publishActionDisabled,
    changes: importChanges,
    checking: importChecking,
    choices: importChoices,
    expandedIds: importExpandedIds,
    frontmatterFields: selectedDestination?.frontmatter_fields ?? [],
    imported: importCompleted,
    isDifferent: !importNeedsDecision && isDifferent && !metadataInvalid,
    lines: changeLines,
    onChoose: onImportChoice,
    onContentOpenChange,
    onImport,
    onSkip: onPublish,
    onToggleExpanded: onImportToggleExpanded,
    onUndo: onImportUndo,
    publishedArticle: articleIsPublished && pull?.state !== 'open',
    pull,
    showImport: importNoticeVisible,
    skipAction: pullLabel === undefined ? 'create' : 'update',
    undoAvailable: importUndoAvailable,
  }

  if (
    initialCheck &&
    !publicationRunning &&
    selectedDestinationId !== undefined &&
    bodyError === undefined
  ) {
    return (
      <ArticlePublishPrStatus
        initialCheck={initialCheck}
        selectedDestinationId={selectedDestinationId}
        bodyError={bodyError}
        checkError={checkError}
        remoteStatus={remoteStatus}
        publicationRunning={publicationRunning}
        publication={publication}
        hasChanges={hasChanges}
        updatedAt={updatedAt}
        contentOpen={contentOpen}
        onContentOpenChange={onContentOpenChange}
        onRetry={onRetry}
      />
    )
  }

  return (
    <>
      {publishedMessage === undefined ? null : (
        <p className="text-sm leading-relaxed text-muted-foreground-strong [h1+&]:-mt-4.5">
          {publishedMessage}
        </p>
      )}
      <div className="flex flex-col gap-8">
        <section aria-label="PR" className="relative flex flex-col gap-5">
          {!initialCheck || publicationRunning ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute z-0 w-px bg-border"
              style={{ bottom: -44, left: 11, top: 12 }}
            />
          ) : null}
          <div className="flex gap-3 md:gap-4">
            <span
              aria-hidden="true"
              className={`relative z-10 flex size-6 shrink-0 items-center justify-center border font-mono text-xs font-bold ${prStepComplete ? 'border-muted-foreground-strong bg-background text-foreground' : 'border-foreground bg-foreground text-background'}`}
            >
              {prStepComplete ? '✓' : '1'}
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

              <ArticlePublishPrStatus
                initialCheck={false}
                selectedDestinationId={selectedDestinationId}
                bodyError={bodyError}
                checkError={checkError}
                remoteStatus={remoteStatus}
                publicationRunning={publicationRunning}
                publication={publication}
                hasChanges={hasChanges}
                updatedAt={updatedAt}
                sameOpenPull={importCompleted ? undefined : sameOpenPull}
                sameMergedPull={importCompleted ? undefined : sameMergedPull}
                contentOpen={contentOpen}
                onContentOpenChange={onContentOpenChange}
                onRetry={onRetry}
              />

              {importNoticeVisible && importCompleted ? (
                <ArticlePublishFeedback
                  {...feedbackProps}
                  isDifferent={false}
                />
              ) : null}

              {pendingImport ? (
                <ArticlePublishFeedback {...feedbackProps} />
              ) : null}

              {showDetails ? (
                <ArticlePublishDestinationDetails
                  actionBusy={actionBusy}
                  destinationChangeButtonRef={destinationChangeButtonRef}
                  destinationSelectorOpen={destinationSelectorOpen}
                  destinationUnavailable={destinationUnavailable}
                  destinations={destinations}
                  articleIsPublished={articleIsPublished}
                  onDestinationSelectorOpenChange={setDestinationSelectorOpen}
                  onRestoreDestinationFocus={() => {
                    restoreDestinationFocus.current = true
                  }}
                  onDestinationChange={onDestinationChange}
                  onSlugChange={onSlugChange}
                  onSlugEditingChange={setSlugEditing}
                  publishedSlug={publishedSlug}
                  selectedDestination={selectedDestination}
                  selectedDestinationId={selectedDestinationId}
                  slug={slug}
                  slugEditing={isSlugEditing}
                  targetFrontmatter={targetFrontmatter}
                />
              ) : null}

              {showDetails ? (
                <ArticlePublishMetadata
                  dateUnavailable={dateUnavailable}
                  destinationId={selectedDestinationId}
                  disabled={actionBusy}
                  fields={selectedDestination?.frontmatter_fields ?? []}
                  frontmatter={frontmatter}
                  issue={frontmatterIssue}
                  lockedDateLine={lockedDateLine}
                  onBackToArticle={onBackToArticle}
                  onChange={onFrontmatterChange}
                  templateFrontmatter={templateFrontmatter}
                  values={frontmatterValues}
                />
              ) : null}

              {!publicationRunning &&
              remoteStatus === 'checking' &&
              !initialCheck ? (
                <p
                  className="text-sm leading-relaxed text-muted-foreground-strong"
                  role="status"
                >
                  公開先と本文を比べています…
                </p>
              ) : null}

              {!publicationRunning &&
              remoteStatus === 'failed' &&
              !initialCheck ? (
                <ArticlePublishCheckFailure
                  message={checkError}
                  onRetry={onRetry}
                />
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

              <ArticlePublishFeedback
                {...feedbackProps}
                imported={false}
                showImport={false}
              />

              {actionBusy ? (
                <p
                  className="text-sm text-muted-foreground-strong"
                  role="status"
                >
                  {pullLabel === undefined
                    ? 'PR を作成しています…'
                    : `${pullLabel} を更新しています…`}
                </p>
              ) : null}

              {!publicationRunning &&
              contentOpen &&
              sameOpenPull !== undefined ? (
                <p className="text-sm leading-relaxed text-muted-foreground-strong">
                  ここを変えると、もう一度 PR の更新が必要になります。
                </p>
              ) : null}

              {publicationRunning ||
              isDifferent ||
              showInvalidPublishAction ||
              sameOpenPull !== undefined ? (
                <div className="flex w-full flex-col items-stretch gap-3 md:w-auto md:flex-row md:flex-wrap md:items-start">
                  {!publicationRunning &&
                  (isDifferent || showInvalidPublishAction) &&
                  !importNeedsDecision ? (
                    <Button
                      disabled={publishActionDisabled}
                      className="article-publish-action-text h-12 w-full md:article-publish-action-text-desktop md:h-9 md:w-auto"
                      onClick={onPublish}
                      type="button"
                      variant="solid"
                    >
                      {actionBusy
                        ? pullLabel === undefined
                          ? '作成しています…'
                          : '更新しています…'
                        : getArticlePublishActionLabel(
                            pullLabel,
                            importNeedsDecision,
                          )}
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
        <ArticlePublishPublication
          articleUrlTemplate={selectedDestination?.article_url_template}
          canPublish={
            remoteStatus === 'ready' &&
            hasChanges === false &&
            pull?.state === 'open' &&
            response?.sha !== null &&
            response?.sha !== undefined &&
            !actionBusy &&
            !importNeedsDecision
          }
          destinationId={selectedDestinationId}
          hasChanges={hasChanges}
          initialCheck={initialCheck}
          onPublish={onStartPublication}
          pathTemplate={selectedDestination?.path_template}
          publication={publication}
          refreshPending={publicationRefreshPending}
          requestFailure={publicationRequestFailure}
          requestRejection={publicationRequestRejection}
          requestPending={publicationRequestPending}
          requestSlug={publicationRequestSlug}
          response={response}
          remoteStatus={remoteStatus}
          slug={exportTargetState.target?.slug ?? slug}
          hasGithubImportChanges={hasGithubImportChanges}
        />
      </div>
    </>
  )
}
