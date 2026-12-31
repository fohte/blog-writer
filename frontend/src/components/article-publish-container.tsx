import { useEffect, useRef, useState } from 'react'
import type * as Y from 'yjs'

import {
  articlePublishHasChanges,
  getArticlePublishTargetState,
} from '#article/article-publish-content'
import { readBody } from '#article/body'
import {
  createArticleFrontmatter,
  createArticleFrontmatterForPublish,
  exportArticleBody,
  prependArticleFrontmatter,
} from '#article/export'
import { ArticlePublishView } from '#components/article-publish-view'
import { useArticlePublishRemote } from '#hooks/use-article-publish-remote'
import type { ArticlePulls } from '#hooks/use-article-pulls'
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
}

type BodyExportState =
  | { body: string; format: ExportDestination['format']; status: 'pending' }
  | {
      body: string
      format: ExportDestination['format']
      status: 'ready'
      content: string
    }
  | {
      body: string
      format: ExportDestination['format']
      status: 'failed'
      error: string
    }

export function ArticlePublishContainer({
  article,
  articlePulls,
  doc,
  destinations,
  client,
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
  const [bodyExport, setBodyExport] = useState<BodyExportState>()
  const [actionBusy, setActionBusy] = useState(false)
  const [actionError, setActionError] = useState<string>()
  const [contentOpen, setContentOpen] = useState(false)
  const bodyExportId = useRef(0)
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
  const bodyExportIsCurrent =
    bodyExport !== undefined &&
    bodyExport.body === body &&
    bodyExport.format === destinationFormat

  useEffect(() => {
    return () => {
      bodyExportId.current += 1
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
    comparisonReady: bodyExportIsCurrent && bodyExport.status === 'ready',
    frontmatter: resolvedFrontmatter,
    slug,
  })
  const { targetFrontmatter, targetState: exportTargetState } =
    getArticlePublishTargetState({
      frontmatter: resolvedFrontmatter,
      path: remote.response?.path ?? null,
      pathTemplate: selectedDestination?.path_template ?? '',
      remoteContent: remote.response?.content ?? null,
      slug,
    })
  const target = exportTargetState.target

  useEffect(() => {
    if (destinationFormat === undefined) {
      setBodyExport(undefined)
      return
    }
    const currentExportId = bodyExportId.current + 1
    bodyExportId.current = currentExportId
    setBodyExport({ body, format: destinationFormat, status: 'pending' })
    void exportArticleBody(body, destinationFormat).match(
      (content) => {
        if (bodyExportId.current === currentExportId) {
          setBodyExport({
            body,
            format: destinationFormat,
            status: 'ready',
            content,
          })
        }
      },
      (exportError) => {
        if (bodyExportId.current === currentExportId) {
          setBodyExport({
            body,
            format: destinationFormat,
            status: 'failed',
            error: exportError.message,
          })
        }
      },
    )
  }, [body, destinationFormat])

  const bodyError =
    bodyExportIsCurrent && bodyExport.status === 'failed'
      ? bodyExport.error
      : undefined
  const content =
    bodyExportIsCurrent && bodyExport.status === 'ready'
      ? prependArticleFrontmatter(targetFrontmatter, bodyExport.content)
      : undefined
  const changeLines =
    content === undefined || remote.response === undefined
      ? []
      : getArticleFileSyncChangedLines(remote.response.content ?? '', content)
  const hasChanges =
    content === undefined ||
    target === undefined ||
    remote.response === undefined ||
    remote.status !== 'ready'
      ? undefined
      : articlePublishHasChanges(
          remote.response.path,
          target.path,
          remote.response.content ?? '',
          content,
        )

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
    setDestinationId(nextId)
    setActionError(undefined)
    updateSettings({ destinationId: nextId })
  }

  async function handlePublish() {
    if (
      actionBusy ||
      hasChanges !== true ||
      content === undefined ||
      target === undefined ||
      selectedDestinationId === undefined ||
      remote.response === undefined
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
        const refreshedTargetState = getArticlePublishTargetState({
          frontmatter: resolvedFrontmatter,
          path: refreshed.response.path,
          pathTemplate: selectedDestination?.path_template ?? '',
          remoteContent: refreshed.response.content,
          slug,
        })
        const refreshedTarget = refreshedTargetState.targetState.target
        const refreshedContent =
          refreshedTarget === undefined ||
          bodyExport?.status !== 'ready' ||
          !bodyExportIsCurrent
            ? undefined
            : prependArticleFrontmatter(
                refreshedTargetState.targetFrontmatter,
                bodyExport.content,
              )
        const changed =
          refreshedTarget !== undefined &&
          refreshedContent !== undefined &&
          articlePublishHasChanges(
            refreshed.response.path,
            refreshedTarget.path,
            refreshed.response.content ?? '',
            refreshedContent,
          )
        setActionError(
          changed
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
      actionError={actionError}
      bodyError={bodyError}
      canPublish={hasChanges === true && content !== undefined}
      changeLines={changeLines}
      contentOpen={contentOpen}
      destinationUnavailable={
        destinationUnavailable && selectedDestinationId === undefined
      }
      destinations={destinations}
      frontmatter={frontmatter}
      initialCheck={remote.isInitialCheck}
      onContentOpenChange={setContentOpen}
      onDestinationChange={handleDestinationChange}
      onFrontmatterChange={(value) => {
        setContentOpen(true)
        setFrontmatter(value)
        frontmatterPersisted.current = true
        updateSettings({ frontmatter: value })
      }}
      onPublish={() => void handlePublish()}
      onRetry={() => void remote.refresh()}
      onSlugChange={(value) => {
        setContentOpen(true)
        return updateSettings({ slug: value })
      }}
      preview={remote.preview}
      remoteStatus={remote.status}
      response={remote.response}
      checkError={remote.error}
      hasChanges={hasChanges}
      selectedDestinationId={selectedDestinationId}
      slug={slug}
      targetFrontmatter={targetFrontmatter}
    />
  )
}
