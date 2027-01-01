import { useEffect, useMemo, useRef, useState } from 'react'
import type * as Y from 'yjs'

import {
  compareArticlePublish,
  frontmatterWithLockedDateLine,
} from '#article/article-publish-content'
import { readBody } from '#article/body'
import {
  createArticleFrontmatter,
  createArticleFrontmatterForPublish,
} from '#article/export'
import { preserveMdxBodySpelling } from '#article/preserve-destination-spelling'
import { readPublishFrontmatterFields } from '#article/publish-frontmatter-fields'
import { ArticlePublishView } from '#components/article-publish-view'
import { useArticlePreviewOgp } from '#hooks/use-article-preview-ogp'
import { useArticlePublication } from '#hooks/use-article-publication'
import { useArticlePublishBody } from '#hooks/use-article-publish-body'
import { useArticlePublishComparison } from '#hooks/use-article-publish-comparison'
import { useArticlePublishImport } from '#hooks/use-article-publish-import'
import { useArticlePublishRemote } from '#hooks/use-article-publish-remote'
import type { ArticlePulls } from '#hooks/use-article-pulls'
import { useRecordSharedArticle } from '#hooks/use-record-shared-article'
import {
  ExportConflictError,
  type ExportDestination,
  publishArticle,
} from '#lib/article-export-api'
import { getArticleFileSyncChangedLines } from '#lib/article-file-sync-diff-lines'
import type { Article, SyncClientApi } from '#lib/sync-client'

type ArticlePublishContainerProps = {
  article: Article
  articlePulls: ArticlePulls
  doc: Y.Doc
  destinations: ExportDestination[]
  client: SyncClientApi
  onBackToArticle: () => void
}

export function ArticlePublishContainer({
  article,
  articlePulls,
  doc,
  destinations,
  client,
  onBackToArticle,
}: ArticlePublishContainerProps) {
  const savedDestinationExists = destinations.some(
    ({ id }) => id === article.exportDestinationId,
  )
  const onlyDestination =
    destinations.length === 1 ? destinations[0] : undefined
  const autoSelectDestination =
    article.exportDestinationId === undefined ? onlyDestination : undefined
  const initialDestination =
    destinations.find(({ id }) => id === article.exportDestinationId) ??
    autoSelectDestination
  const [destinationId, setDestinationId] = useState<string | undefined>(
    initialDestination?.id,
  )
  const slug = article.exportSlug ?? ''
  const [frontmatterCreatedAt] = useState(() => Date.now())
  const [frontmatter, setFrontmatter] = useState(
    article.exportFrontmatter ?? initialDestination?.frontmatter_template ?? '',
  )
  const frontmatterPersisted = useRef(article.exportFrontmatter !== undefined)
  const initialSettingsToPersist = useRef(
    autoSelectDestination === undefined
      ? undefined
      : { exportDestinationId: autoSelectDestination.id },
  )
  const [body, setBody] = useState(() => readBody(doc))
  const [
    initialPublishComparisonComplete,
    setInitialPublishComparisonComplete,
  ] = useState(false)
  const [actionBusy, setActionBusy] = useState(false)
  const [actionError, setActionError] = useState<string>()
  const [contentOpen, setContentOpen] = useState(false)
  const actionRequestId = useRef(0)
  const resolvedFrontmatter = createArticleFrontmatter(
    frontmatter,
    article.title,
    frontmatterCreatedAt,
  )

  const selectedDestination = destinations.find(
    ({ id }) => id === destinationId,
  )
  const selectedDestinationId = selectedDestination?.id
  const destinationUnavailable =
    article.exportDestinationId !== undefined && !savedDestinationExists
  const destinationFormat = selectedDestination?.format
  const { bodyExport, bodyError } = useArticlePublishBody({
    body,
    format: destinationFormat,
  })

  useEffect(() => {
    return () => {
      actionRequestId.current += 1
    }
  }, [])

  useEffect(() => {
    const articleBody = doc.getText('body')
    const updateBody = () => {
      setBody(articleBody.toJSON())
    }
    articleBody.observe(updateBody)
    updateBody()
    return () => {
      articleBody.unobserve(updateBody)
    }
  }, [doc])

  useEffect(() => {
    if (article.exportFrontmatter !== undefined) {
      frontmatterPersisted.current = true
      setFrontmatter(article.exportFrontmatter)
      return
    }
    if (frontmatterPersisted.current || selectedDestination === undefined)
      return
    setFrontmatter(selectedDestination.frontmatter_template)
  }, [article.exportFrontmatter, selectedDestination])

  useEffect(() => {
    const settings = initialSettingsToPersist.current
    if (settings === undefined) return
    initialSettingsToPersist.current = undefined
    client.updateArticleExportSettings(article.id, settings).match(
      () => {},
      (updateError) => {
        setActionError(updateError.message)
      },
    )
  }, [article.id, client])

  const remote = useArticlePublishRemote({
    articleId: article.id,
    destinationId: selectedDestinationId,
    pathTemplate: selectedDestination?.path_template ?? '',
    previewEnabled:
      selectedDestination !== undefined &&
      selectedDestination.article_url_template !== null,
    comparisonReady: bodyExport?.status === 'ready',
    frontmatter: resolvedFrontmatter,
    slug,
  })
  const previewOgp = useArticlePreviewOgp({
    articleId: article.id,
    destinationId: selectedDestinationId,
    articleUrlTemplate: selectedDestination?.article_url_template ?? undefined,
    preview: remote.preview,
  })
  const remoteContent = remote.response?.content
  const publishComparison = useArticlePublishComparison({
    bodyExport,
    format: destinationFormat,
    frontmatter: resolvedFrontmatter,
    pathTemplate: selectedDestination?.path_template ?? '',
    response: remote.response,
    slug,
  })
  const { comparison, comparisonBodyIsSettled } = publishComparison
  const { content, targetFrontmatter } = comparison
  const { target } = publishComparison
  const publishImport = useArticlePublishImport({
    article,
    bodyContent: content,
    client,
    destinationId: selectedDestinationId,
    doc,
    fields: selectedDestination?.frontmatter_fields ?? [],
    format: destinationFormat,
    frontmatterTemplate: frontmatter,
    githubContent: remoteContent,
    pullRequestUrl: remote.response?.pull_request?.url ?? null,
  })
  const publishedDate = remote.response?.published?.date
  const lockedDateLine =
    publishedDate === null || publishedDate === undefined
      ? undefined
      : `date: ${publishedDate}`
  const frontmatterForView = frontmatterWithLockedDateLine(
    frontmatter,
    lockedDateLine,
  )
  const resolvedFrontmatterForView = createArticleFrontmatter(
    frontmatterForView,
    article.title,
    frontmatterCreatedAt,
  )
  const frontmatterRead = useMemo(() => {
    const fields = selectedDestination?.frontmatter_fields ?? []
    return readPublishFrontmatterFields(resolvedFrontmatterForView, fields)
  }, [resolvedFrontmatterForView, selectedDestination])
  const frontmatterIssue = frontmatterRead.ok
    ? undefined
    : frontmatterRead.issue
  const frontmatterValues = frontmatterRead.ok ? frontmatterRead.values : {}
  const publishedPathMatchesTemplate =
    remote.response?.published !== null &&
    remote.response?.published !== undefined &&
    target?.path === remote.response.published.path

  useEffect(() => {
    if (
      remote.status === 'ready' &&
      remote.response !== undefined &&
      comparisonBodyIsSettled
    ) {
      setInitialPublishComparisonComplete(true)
    }
  }, [comparisonBodyIsSettled, remote.response, remote.status])

  const changeLines =
    content === undefined || remote.response === undefined
      ? []
      : getArticleFileSyncChangedLines(remote.response.content ?? '', content)
  const hasChanges =
    remote.status === 'ready' ? comparison.hasChanges : undefined
  const publication = useArticlePublication({
    articleId: article.id,
    publication: article.publication,
    destinationId: selectedDestinationId,
    target,
    hasChanges,
    actionBusy,
    remote,
    articlePulls,
  })
  useRecordSharedArticle({
    articleId: article.id,
    client,
    content: remote.response?.content,
    destinationId: selectedDestinationId,
    isMatching: remote.status === 'ready' && comparison.hasChanges === false,
    pullRequestUrl: remote.response?.pull_request?.url ?? null,
  })
  const initialCheck =
    !initialPublishComparisonComplete &&
    remote.isInitialCheck &&
    (remote.status !== 'ready' ||
      (remote.response !== undefined && !comparisonBodyIsSettled))

  function updateSettings(next: {
    destinationId?: string
    slug?: string | undefined
    frontmatter?: string
  }) {
    return client
      .updateArticleExportSettings(article.id, {
        ...(next.destinationId === undefined
          ? {}
          : { exportDestinationId: next.destinationId }),
        ...('slug' in next ? { exportSlug: next.slug } : {}),
        ...(next.frontmatter === undefined
          ? {}
          : { exportFrontmatter: next.frontmatter }),
      })
      .match(
        () => {
          setActionError(undefined)
          return true
        },
        (updateError) => {
          setActionError(updateError.message)
          return false
        },
      )
  }

  function handleDestinationChange(nextId: string) {
    if (!destinations.some(({ id }) => id === nextId)) return
    publishImport.clearUndo()
    setDestinationId(nextId)
    setActionError(undefined)
    updateSettings({ destinationId: nextId })
  }

  async function handlePublish() {
    if (
      actionBusy ||
      publishImport.checking ||
      hasChanges !== true ||
      content === undefined ||
      target === undefined ||
      selectedDestinationId === undefined ||
      remote.response === undefined ||
      frontmatterIssue !== undefined
    ) {
      return
    }

    const currentActionRequestId = actionRequestId.current + 1
    actionRequestId.current = currentActionRequestId
    const sentContent = content
    const sentTarget = target
    const sentDestinationId = selectedDestinationId
    const sentResponse = remote.response
    const sentSha = sentResponse.sha
    setActionBusy(true)
    setActionError(undefined)
    if (sentResponse.content === null) {
      const storedFrontmatter = createArticleFrontmatterForPublish(
        frontmatter,
        frontmatterCreatedAt,
      )
      if (!updateSettings({ frontmatter: storedFrontmatter })) {
        setActionBusy(false)
        return
      }
      frontmatterPersisted.current = true
      setFrontmatter(storedFrontmatter)
    }
    const result = await publishArticle(fetch, sentDestinationId, article.id, {
      ...(sentTarget.date === undefined ? {} : { date: sentTarget.date }),
      slug: sentTarget.slug,
      content: sentContent,
      sha: sentSha,
    }).match(
      (response) => ({ response }) as const,
      (requestError) => ({ requestError }) as const,
    )
    if ('response' in result) {
      client
        .recordSharedArticle(
          article.id,
          sentDestinationId,
          result.response.url,
          sentContent,
        )
        .match(
          () => undefined,
          () => undefined,
        )
    }
    if (actionRequestId.current !== currentActionRequestId) {
      return
    }

    if ('requestError' in result) {
      if (result.requestError instanceof ExportConflictError) {
        setActionBusy(false)
        const refreshed = await remote.refresh()
        if (
          actionRequestId.current !== currentActionRequestId ||
          !refreshed.ok
        ) {
          return
        }
        const refreshedBodySpelling =
          destinationFormat === 'mdx' &&
          refreshed.response.content != null &&
          bodyExport?.status === 'ready'
            ? await preserveMdxBodySpelling(
                bodyExport.content,
                refreshed.response.content,
              )
            : undefined
        const refreshedComparison = compareArticlePublish({
          body: bodyExport?.status === 'ready' ? bodyExport.content : undefined,
          preservedBody: refreshedBodySpelling,
          frontmatter: resolvedFrontmatter,
          pathTemplate: selectedDestination?.path_template ?? '',
          response: refreshed.response,
          slug,
        })
        setActionError(
          refreshedComparison.hasChanges === true
            ? `${result.requestError.message}最新の差分を取り直しました。`
            : undefined,
        )
        return
      }
      setActionError(result.requestError.message)
      setActionBusy(false)
      return
    }

    setContentOpen(false)
    articlePulls.reload()
    await remote.refresh()
    if (actionRequestId.current === currentActionRequestId) {
      setActionBusy(false)
    }
  }

  return (
    <ArticlePublishView
      actionBusy={actionBusy}
      actionError={actionError ?? publishImport.error}
      bodyError={bodyError}
      canPublish={
        hasChanges === true && content !== undefined && !publishImport.checking
      }
      changeLines={changeLines}
      contentOpen={contentOpen}
      destinationUnavailable={
        destinationUnavailable && selectedDestinationId === undefined
      }
      destinations={destinations}
      frontmatter={frontmatterForView}
      frontmatterValues={frontmatterValues}
      frontmatterIssue={frontmatterIssue}
      lockedDateLine={lockedDateLine}
      initialCheck={initialCheck}
      onContentOpenChange={setContentOpen}
      onDestinationChange={handleDestinationChange}
      onFrontmatterChange={(value) => {
        publishImport.clearUndo()
        const next = frontmatterWithLockedDateLine(value, lockedDateLine)
        setContentOpen(true)
        setFrontmatter(next)
        frontmatterPersisted.current = true
        updateSettings({ frontmatter: next })
      }}
      onPublish={() => void handlePublish()}
      importChecking={publishImport.checking}
      importChanges={
        publishImport.hasGithubChanges ? publishImport.changes : []
      }
      importBodyChanges={publishImport.bodyChanges}
      hasGithubImportChanges={
        publishImport.hasGithubChanges || publishImport.checking
      }
      importChoices={publishImport.choices}
      importBodyChanged={publishImport.hasBodyChanges}
      importCompleted={publishImport.imported}
      importUndoAvailable={publishImport.undoAvailable}
      importCanApply={publishImport.canImport}
      importExpandedIds={publishImport.expandedIds}
      onImportChoice={publishImport.choose}
      onImportToggleExpanded={publishImport.toggleExpanded}
      onImport={() => {
        if (publishImport.apply()) {
          frontmatterPersisted.current = true
          void remote.refresh()
        }
      }}
      onImportUndo={() => {
        const restored = publishImport.undo()
        if (restored === undefined) return
        frontmatterPersisted.current = restored.frontmatter !== undefined
        setFrontmatter(restored.editorFrontmatter)
      }}
      onStartPublication={() => void publication.start()}
      onBackToArticle={onBackToArticle}
      onRetry={() => void remote.refresh()}
      onSlugChange={(value) => {
        setContentOpen(true)
        return updateSettings({ slug: value })
      }}
      preview={remote.preview}
      previewOgpState={previewOgp.state}
      onPreviewOgpRetry={previewOgp.retry}
      onPreviewOgpImageLoad={previewOgp.onImageLoad}
      onPreviewOgpImageError={previewOgp.onImageError}
      remoteStatus={remote.status}
      response={remote.response}
      publication={article.publication}
      publicationRequestPending={publication.pending}
      publicationRequestSlug={publication.requestSlug}
      publicationRefreshPending={publication.refreshPending}
      publicationRequestFailure={publication.requestFailure}
      publicationRequestRejection={publication.requestRejection}
      checkError={remote.error}
      hasChanges={hasChanges}
      selectedDestinationId={selectedDestinationId}
      templateFrontmatter={frontmatter}
      publishedSlug={publishedPathMatchesTemplate}
      slug={publishedPathMatchesTemplate ? target.slug : slug}
      targetFrontmatter={targetFrontmatter}
    />
  )
}
