import { useCallback, useEffect, useState } from 'react'
import * as Y from 'yjs'

import type {
  ArticlePublicationViewStatus,
  PublicationFailure,
} from '#article/article-publication'
import { saveFrontmatterField } from '#article/save-frontmatter-field'
import {
  type ArticleEditorIntegrationProps,
  ArticleEditorView,
} from '#components/article-editor-view'
import { ArticleInfoFields } from '#components/article-info-fields'
import {
  useArticleContent,
  useArticleOpening,
  useClientValue,
} from '#hooks/use-article-opening'
import { fetchOgp } from '#lib/ogp-api'
import type { Article, SyncClientApi, SyncState } from '#lib/sync-client'

type ArticleEditorPageProps = {
  article: Article
  published?: boolean | undefined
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
  published = false,
  slugLocked,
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
  articleInfo,
  onViewChange,
  sourcesPanel,
}: ArticleEditorPageProps) {
  const [doc, setDoc] = useState<Y.Doc>()
  const [error, setError] = useState<string>()
  const getOgp = useCallback((url: string) => fetchOgp(fetch, url), [])
  const hasContent = useArticleContent(client, article.id)
  const waiting = !hasContent && error === undefined
  const opening = useArticleOpening(client, article.id, waiting)
  const loadingCopy = useClientValue(client, () =>
    client.isLoadingLocalCopy(article.id),
  )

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
      published={published}
      slugLocked={slugLocked}
      publicationStatus={publicationStatus}
      publicationFailure={publicationFailure}
      doc={hasContent && !loadingCopy ? doc : undefined}
      opening={waiting ? opening : undefined}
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
              return saveFrontmatterField(
                client,
                article.id,
                destination,
                field,
                value,
              ).match(
                () => {
                  setError(undefined)
                  return true
                },
                (saveError) => {
                  setError(saveError.message)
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
          ? doc === undefined || loadingCopy
            ? { kind: 'loading' }
            : undefined
          : { kind: 'error', message: error }
      }
      title={article.title}
      slug={article.exportSlug}
    />
  )
}
