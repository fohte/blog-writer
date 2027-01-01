import { useCallback, useEffect, useState } from 'react'
import * as Y from 'yjs'

import type {
  ArticlePublicationViewStatus,
  PublicationFailure,
} from '#article/article-publication'
import {
  type ArticleEditorIntegrationProps,
  ArticleEditorView,
} from '#components/article-editor-view'
import { fetchOgp } from '#lib/ogp-api'
import type { Article, SyncClientApi, SyncState } from '#lib/sync-client'

type ArticleEditorPageProps = {
  article: Article
  slugLocked?: boolean | undefined
  publicationStatus?: ArticlePublicationViewStatus
  publicationFailure?: PublicationFailure | undefined
  client: SyncClientApi
  onBack: () => void
  error?: string | undefined
  syncStatus?: SyncState | undefined
  syncedAt?: number | undefined
  requiresAuthentication: boolean
  onLoginAgain: () => void
} & ArticleEditorIntegrationProps

export function ArticleEditorPage({
  article,
  slugLocked = false,
  publicationStatus,
  publicationFailure,
  client,
  onBack,
  error: syncError,
  syncStatus,
  syncedAt,
  requiresAuthentication,
  onLoginAgain,
  editorExtensions,
  articleNotice,
  fileSync,
  publish,
  onViewChange,
  sourcesPanel,
}: ArticleEditorPageProps) {
  const [doc, setDoc] = useState<Y.Doc>()
  const [error, setError] = useState<string>()
  const getOgp = useCallback((url: string) => fetchOgp(fetch, url), [])

  useEffect(() => {
    setDoc(undefined)
    setError(undefined)
    client.openDocument(article.id).match(
      (openedDoc) => {
        setDoc(openedDoc)
      },
      (openError) => {
        setError(openError.message)
      },
    )
  }, [article.id, client])

  return (
    <ArticleEditorView
      key={article.id}
      articleId={article.id}
      slugLocked={slugLocked}
      publicationStatus={publicationStatus}
      publicationFailure={publicationFailure}
      doc={doc}
      editorExtensions={editorExtensions}
      fetchOgp={getOgp}
      articleNotice={articleNotice}
      fileSync={fileSync}
      syncFilePath={article.syncFilePath}
      syncFileStatus={article.syncFileStatus ?? 'unset'}
      publish={publish}
      onBack={onBack}
      onViewChange={onViewChange}
      onLoginAgain={onLoginAgain}
      onTitleChange={(title) =>
        client.updateArticleTitle(article.id, title).match(
          () => {
            setError(undefined)
            return true
          },
          (updateError) => {
            setError(updateError.message)
            return false
          },
        )
      }
      onSlugChange={(slug) =>
        client
          .updateArticleExportSettings(article.id, { exportSlug: slug })
          .match(
            () => {
              setError(undefined)
              return true
            },
            (updateError) => {
              setError(updateError.message)
              return false
            },
          )
      }
      sourcesPanel={sourcesPanel}
      syncError={syncError}
      syncStatus={syncStatus}
      syncedAt={syncedAt}
      requiresAuthentication={requiresAuthentication}
      status={
        error === undefined
          ? doc === undefined
            ? { kind: 'loading' }
            : undefined
          : { kind: 'error', message: error }
      }
      title={article.title}
      slug={article.exportSlug}
    />
  )
}
