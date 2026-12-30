import { useCallback, useEffect, useState } from 'react'
import * as Y from 'yjs'

import {
  type ArticleEditorIntegrationProps,
  ArticleEditorView,
} from '#components/article-editor-view'
import { fetchOgp } from '#lib/ogp-api'
import type { Article, SyncClientApi, SyncState } from '#lib/sync-client'

type ArticleEditorPageProps = {
  article: Article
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
  client,
  onBack,
  error: syncError,
  syncStatus,
  syncedAt,
  requiresAuthentication,
  onLoginAgain,
  editorExtensions,
  articleNotice,
  exportScreen,
  exportActive,
  exportSection,
  onOpenExport,
  onCloseExport,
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
      doc={doc}
      editorExtensions={editorExtensions}
      fetchOgp={getOgp}
      articleNotice={articleNotice}
      exportScreen={exportScreen}
      exportActive={exportActive}
      exportSection={exportSection}
      onOpenExport={onOpenExport}
      onCloseExport={onCloseExport}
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
