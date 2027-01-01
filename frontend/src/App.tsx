import { useParams, useRouter, useRouterState } from '@tanstack/react-router'
import { useCallback, useEffect, useRef, useState } from 'react'

import { ArticleEditorImportNotice } from '#components/article-editor-import-notice'
import { ArticleFileSyncBanner } from '#components/article-file-sync-banner'
import { ArticleFileSyncSection } from '#components/article-file-sync-section'
import { ArticlePublishScreen } from '#components/article-publish-screen'
import { UnapplicableProposalsNotice } from '#components/unapplicable-proposals-notice'
import { storedProposalExtension } from '#editor/index'
import { useArticlePulls } from '#hooks/use-article-pulls'
import { useOnline } from '#hooks/use-online'
import {
  ExportApiError,
  type ExportDestination,
  getExportDestinations,
} from '#lib/article-export-api'
import {
  type FileSyncConfiguration,
  getFileSyncConfiguration,
} from '#lib/file-sync-api'
import { useSyncClient } from '#lib/use-sync-client'
import { ArticleWorkspace } from '#pages/article-workspace'
import { SourcePanel } from '#research/source-panel'

export function App() {
  const router = useRouter()
  const routeId = useRouterState({
    select: (state) => state.matches.at(-1)?.routeId,
  })
  const { articleId } = useParams({ strict: false })
  const online = useOnline()
  const publishHistoryArticleId = useRef<string | undefined>(undefined)
  const [fileSyncConfiguration, setFileSyncConfiguration] =
    useState<FileSyncConfiguration>()
  const [fileSyncConfigurationError, setFileSyncConfigurationError] =
    useState<string>()
  const [exportDestinations, setExportDestinations] =
    useState<ExportDestination[]>()
  const [exportDestinationsError, setExportDestinationsError] =
    useState<string>()
  const [exportDestinationsState, setExportDestinationsState] = useState<
    'loading' | 'disabled' | 'loaded' | 'error'
  >('loading')
  const exportDestinationsRequest = useRef(0)
  const {
    articles,
    statuses,
    client,
    ready,
    canCreate,
    error,
    actionError,
    duplicatingIds,
    duplicateFailure,
    requiresAuthentication,
    createArticle,
    duplicateArticle,
    trashArticle,
    restoreArticle,
  } = useSyncClient()
  const articlePulls = useArticlePulls(exportDestinations)
  const articleIndexState = client?.getArticleIndexState()
  const articleExists = articles.some(({ id }) => id === articleId)
  const articleIndexReady =
    ready &&
    (client === undefined ||
      articleIndexState === 'synced' ||
      (articleIndexState === 'local' && !online))
  const loadingArticle =
    articleId !== undefined && !articleExists && !articleIndexReady

  useEffect(() => {
    if (articleId !== undefined && articleIndexReady && !articleExists) {
      void router.navigate({ to: '/', replace: true })
    }
  }, [articleExists, articleId, articleIndexReady, router])

  useEffect(() => {
    let active = true
    void getFileSyncConfiguration(fetch).match(
      (configuration) => {
        if (active) {
          setFileSyncConfiguration(configuration)
          setFileSyncConfigurationError(undefined)
        }
      },
      (loadError) => {
        if (active) {
          console.warn('File sync configuration request failed', loadError)
          setFileSyncConfigurationError(loadError.message)
        }
      },
    )
    return () => {
      active = false
    }
  }, [])

  const reloadExportDestinations = useCallback(() => {
    const requestId = exportDestinationsRequest.current + 1
    exportDestinationsRequest.current = requestId
    setExportDestinations(undefined)
    setExportDestinationsError(undefined)
    setExportDestinationsState('loading')
    void getExportDestinations(fetch).match(
      (response) => {
        if (exportDestinationsRequest.current !== requestId) return
        setExportDestinations(response.destinations)
        setExportDestinationsState('loaded')
      },
      (loadError) => {
        if (exportDestinationsRequest.current !== requestId) return
        if (
          loadError instanceof ExportApiError &&
          loadError.status === 503 &&
          loadError.cause === undefined
        ) {
          setExportDestinations(undefined)
          setExportDestinationsState('disabled')
          return
        }
        console.warn('Publishing destinations request failed', loadError)
        setExportDestinationsError(loadError.message)
        setExportDestinationsState('error')
      },
    )
  }, [])

  useEffect(() => {
    reloadExportDestinations()
    return () => {
      exportDestinationsRequest.current += 1
    }
  }, [reloadExportDestinations])

  const publishAvailable =
    exportDestinationsError !== undefined ||
    (exportDestinations?.length ?? 0) > 0
  const openPublish = () => {
    if (articleId !== undefined) publishHistoryArticleId.current = articleId
    if (articleId !== undefined) {
      void router.navigate({
        to: '/articles/$articleId/export',
        params: { articleId },
      })
    }
  }

  return (
    <ArticleWorkspace
      articles={articles}
      client={client}
      error={error}
      actionError={actionError}
      loadingArticle={loadingArticle}
      editorExtensions={({ doc }) => [storedProposalExtension(doc)]}
      articleNotice={(context) => {
        const article = articles.find(({ id }) => id === context.articleId)
        return (
          <>
            <UnapplicableProposalsNotice doc={context.doc} />
            {fileSyncConfiguration?.enabled === true ? (
              <ArticleFileSyncBanner
                context={context}
                initialPath={article?.syncFilePath}
                initialStatus={article?.syncFileStatus ?? 'unset'}
              />
            ) : null}
          </>
        )
      }}
      fileSync={{
        configurationError: fileSyncConfigurationError,
        dialog: (context) => {
          const article = articles.find(({ id }) => id === context.articleId)
          return (
            <ArticleFileSyncSection
              articleId={context.articleId}
              directory={
                fileSyncConfiguration?.enabled === true
                  ? fileSyncConfiguration.directory
                  : undefined
              }
              doc={context.doc}
              initialPath={article?.syncFilePath}
              initialStatus={article?.syncFileStatus ?? 'unset'}
              onClose={context.closeFileSyncDialog}
              replaceBody={context.replaceBody}
            />
          )
        },
        enabled: fileSyncConfiguration?.enabled === true,
      }}
      onCreateArticle={createArticle}
      onDuplicateArticle={duplicateArticle}
      duplicatingIds={duplicatingIds}
      duplicateFailure={duplicateFailure}
      onRestoreArticle={restoreArticle}
      onTrashArticle={trashArticle}
      onOpenArticle={(id) => {
        if (id === undefined) {
          void router.navigate({ to: '/' })
          return
        }
        void router.navigate({
          to: '/articles/$articleId',
          params: { articleId: id },
        })
      }}
      selectedArticleId={articleId ?? null}
      publish={{
        active: routeId === '/articles/$articleId/export',
        available: publishAvailable,
        onOpen: openPublish,
        onClose: () => {
          if (articleId !== undefined) {
            if (publishHistoryArticleId.current === articleId) {
              router.history.back()
            } else {
              void router.navigate({
                to: '/articles/$articleId',
                params: { articleId },
                replace: true,
              })
            }
          }
        },
        notice: (context) => {
          const article = articles.find(({ id }) => id === context.articleId)
          return article && client && exportDestinations ? (
            <ArticleEditorImportNotice
              article={article}
              articlePulls={articlePulls}
              client={client}
              context={context}
              destinations={exportDestinations}
            />
          ) : null
        },
        screen: (context) => (
          <ArticlePublishScreen
            article={articles.find(({ id }) => id === context.articleId)}
            articlePulls={articlePulls}
            client={client}
            context={context}
            destinationError={exportDestinationsError}
            destinations={exportDestinations}
            onRetryDestinations={reloadExportDestinations}
          />
        ),
      }}
      articleInfo={{
        state: exportDestinationsState,
        destinations: exportDestinations ?? [],
        onOpenPublish: openPublish,
        onRetryDestinations: reloadExportDestinations,
      }}
      sourcesPanel={(context) => (
        <SourcePanel
          articleId={context.articleId}
          doc={context.doc}
          isMobile={context.isMobile}
          onDetailOpenChange={context.onSourceDetailOpenChange}
          onCloseMobilePanel={context.closePanel}
          visible={context.sourcesVisible}
        />
      )}
      readArticlePull={articlePulls.read}
      ready={canCreate}
      requiresAuthentication={requiresAuthentication}
      statuses={statuses}
    />
  )
}
