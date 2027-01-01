import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type * as Y from 'yjs'

import { getArticlePublicationView } from '#article/article-publication'
import { readBody } from '#article/body'
import { createArticleFrontmatter } from '#article/export'
import { ArticleEditorImportBanner } from '#components/article-editor-import-banner'
import type { ArticleEditorNoticeContext } from '#components/article-editor-types'
import { useArticlePublishBody } from '#hooks/use-article-publish-body'
import { useArticlePublishComparison } from '#hooks/use-article-publish-comparison'
import { useArticlePublishImport } from '#hooks/use-article-publish-import'
import { useArticlePublishRemote } from '#hooks/use-article-publish-remote'
import type { ArticlePulls } from '#hooks/use-article-pulls'
import type { ExportDestination } from '#lib/article-export-api'
import type { Article, SyncClientApi } from '#lib/sync-client'

type ArticleEditorImportNoticeProps = {
  article: Article
  articlePulls: ArticlePulls
  client: SyncClientApi
  destinations: ExportDestination[]
  context: ArticleEditorNoticeContext
}

type Snapshot = { article: Article; body: string }

/** Tells the writer about changes on GitHub to a published article or an open pull request. */
export function ArticleEditorImportNotice({
  article,
  articlePulls,
  client,
  destinations,
  context,
}: ArticleEditorImportNoticeProps) {
  const destination = destinations.find(
    ({ id }) => id === article.exportDestinationId,
  )
  const pull = articlePulls.read(article.exportDestinationId, article.id)
  const publication = getArticlePublicationView(
    article.publication,
    article.exportDestinationId,
    pull,
  )
  if (
    destination === undefined ||
    publication.status === 'running' ||
    !(publication.published || pull?.state === 'open')
  )
    return null

  return (
    <SyncedComparison
      article={article}
      client={client}
      context={context}
      destination={destination}
      key={destination.id}
    />
  )
}

type ComparisonProps = {
  article: Article
  client: SyncClientApi
  context: ArticleEditorNoticeContext
  destination: ExportDestination
}

// Comparing before the first sync would read an outdated body or record.
function SyncedComparison(props: ComparisonProps) {
  const { article, client, context } = props
  const synced =
    context.syncStatus === 'synced' &&
    client.getArticleIndexState() === 'synced'
  const [snapshot, setSnapshot] = useState<Snapshot>()
  useEffect(() => {
    if (synced && snapshot === undefined)
      setSnapshot({ article, body: readBody(context.doc) })
  }, [article, context.doc, snapshot, synced])

  return snapshot === undefined ? null : (
    <Comparison {...props} snapshot={snapshot} />
  )
}

function useBodyChangedFrom(doc: Y.Doc, body: string) {
  const subscribe = useCallback(
    (listener: () => void) => {
      doc.on('update', listener)
      return () => {
        doc.off('update', listener)
      }
    },
    [doc],
  )
  return useSyncExternalStore(subscribe, () => readBody(doc) !== body)
}

function Comparison({
  article,
  client,
  context,
  destination,
  snapshot,
}: ComparisonProps & { snapshot: Snapshot }) {
  const original = snapshot.article
  const [checkedAt] = useState(() => Date.now())
  const [found, setFound] = useState<'github' | 'both' | 'none'>()
  const [imported, setImported] = useState(false)
  const template =
    original.exportFrontmatter ?? destination.frontmatter_template
  const frontmatter = createArticleFrontmatter(
    template,
    original.title,
    checkedAt,
  )
  const slug = original.exportSlug ?? ''
  const { bodyExport, bodyError } = useArticlePublishBody({
    body: snapshot.body,
    format: destination.format,
  })
  const remote = useArticlePublishRemote({
    articleId: article.id,
    destinationId: destination.id,
    pathTemplate: destination.path_template,
    previewEnabled: false,
    comparisonReady: bodyExport?.status === 'ready',
    frontmatter,
    slug,
  })
  const checkError = bodyError ?? remote.error
  // A failed check looks the same on screen as finding no change.
  useEffect(() => {
    if (checkError !== undefined)
      console.warn('Checking the destination for changes failed', checkError)
  }, [checkError])
  const { comparison } = useArticlePublishComparison({
    bodyExport,
    format: destination.format,
    frontmatter,
    pathTemplate: destination.path_template,
    response: remote.response,
    slug,
  })
  const publishImport = useArticlePublishImport({
    // The live article is only needed to drop the undo after an edit.
    article: imported ? article : original,
    body: snapshot.body,
    bodyContent: comparison.content,
    client,
    destinationId: destination.id,
    doc: context.doc,
    fields: destination.frontmatter_fields,
    format: destination.format,
    frontmatterTemplate: template,
    githubContent: remote.response?.content,
    pullRequestUrl: remote.response?.pull_request?.url ?? null,
  })
  const bodyChanged = useBodyChangedFrom(context.doc, snapshot.body)
  const edited =
    bodyChanged ||
    article.title !== original.title ||
    article.exportFrontmatter !== original.exportFrontmatter

  const settled =
    comparison.content !== undefined &&
    remote.response?.content != null &&
    !publishImport.checking
  const { hasBaseline, hasGithubChanges, hasBodyChanges } = publishImport
  // The first result is kept, so that later edits cannot raise a notice.
  useEffect(() => {
    if (!settled || found !== undefined) return
    setFound(
      !hasGithubChanges
        ? 'none'
        : // Without a record, edits of the body cannot be told apart, and a
          // one-click import would discard them.
          !hasBaseline || hasBodyChanges
          ? 'both'
          : 'github',
    )
  }, [found, hasBaseline, hasBodyChanges, hasGithubChanges, settled])

  const kind = imported
    ? publishImport.undoAvailable
      ? 'imported'
      : undefined
    : found === 'none' || found === undefined
      ? undefined
      : edited
        ? 'both'
        : found
  if (kind === undefined || context.slot === null) return null

  return createPortal(
    <ArticleEditorImportBanner
      kind={kind}
      mobile={context.isMobile}
      onImport={() => {
        if (publishImport.apply()) setImported(true)
        else context.onOpenPublish()
      }}
      onOpenDiff={context.onOpenPublish}
      onUndo={() => {
        publishImport.undo()
        setImported(false)
      }}
    />,
    context.slot,
  )
}
