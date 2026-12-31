import { useCallback, useEffect, useState } from 'react'
import * as Y from 'yjs'

import { updateFrontmatterField } from '#article/frontmatter-fields'
import {
  type ArticleEditorIntegrationProps,
  ArticleEditorView,
} from '#components/article-editor-view'
import { ArticleInfoFields } from '#components/article-info-fields'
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
  fileSync,
  publish,
  articleInfo,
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
      fileSync={fileSync}
      syncFilePath={article.syncFilePath}
      syncFileStatus={article.syncFileStatus ?? 'unset'}
      publish={publish}
      belowSlug={
        articleInfo ? (
          <ArticleInfoFields
            article={article}
            destinations={
              articleInfo.state === 'loaded' ? articleInfo.destinations : []
            }
            destinationState={articleInfo.state}
            onOpenPublish={articleInfo.onOpenPublish}
            onRetryDestinations={articleInfo.onRetryDestinations}
            onSaveField={(destinationId, field, value) => {
              const destination = articleInfo.destinations.find(
                ({ id }) => id === destinationId,
              )
              if (articleInfo.state !== 'loaded' || !destination) return false
              const currentArticle = client
                .listArticles()
                .find(({ id }) => id === article.id)
              if (
                currentArticle === undefined ||
                (currentArticle.exportDestinationId !== undefined &&
                  currentArticle.exportDestinationId !== destinationId)
              )
                return false
              const source =
                currentArticle.exportFrontmatter ??
                destination.frontmatter_template
              return updateFrontmatterField(source, field, value).match(
                (frontmatter) => {
                  if (frontmatter === source) return frontmatter
                  return client
                    .updateArticleExportSettings(currentArticle.id, {
                      ...(currentArticle.exportDestinationId === undefined
                        ? { exportDestinationId: destinationId }
                        : {}),
                      exportFrontmatter: frontmatter,
                    })
                    .match(
                      () => {
                        setError(undefined)
                        return frontmatter
                      },
                      (updateError) => {
                        setError(updateError.message)
                        return false
                      },
                    )
                },
                (updateError) => {
                  setError(updateError.message)
                  return false
                },
              )
            }}
          />
        ) : undefined
      }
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
