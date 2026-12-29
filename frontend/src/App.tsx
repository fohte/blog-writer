import { useParams, useRouter, useRouterState } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'

import { ArticleExportContainer } from '#components/article-export-container'
import type { ArticleExportSection } from '#components/article-export-screen'
import { ArticleFileSyncBanner } from '#components/article-file-sync-banner'
import { SettingsView } from '#components/settings-view'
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
  const retainedArticleId = useRef<string | undefined>(undefined)
  const exportHistoryArticleId = useRef<string | undefined>(undefined)
  const [exportSection, setExportSection] = useState<ArticleExportSection>()
  const showSettings = routeId === '/settings'
  const exportActive = routeId === '/articles/$articleId/export'
  const [fileSyncConfiguration, setFileSyncConfiguration] =
    useState<FileSyncConfiguration>()
  const [fileSyncConfigurationError, setFileSyncConfigurationError] =
    useState<string>()
  const [exportDestinations, setExportDestinations] =
    useState<ExportDestination[]>()
  const [exportDestinationsError, setExportDestinationsError] =
    useState<string>()
  const {
    articles,
    statuses,
    client,
    ready,
    canCreate,
    error,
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
        if (active) setFileSyncConfigurationError(loadError.message)
      },
    )
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    let active = true
    void getExportDestinations(fetch).match(
      (response) => {
        if (active) {
          setExportDestinations(response.destinations)
          setExportDestinationsError(undefined)
        }
      },
      (loadError) => {
        if (!active) return
        if (loadError instanceof ExportApiError && loadError.status === 503) {
          setExportDestinations(undefined)
          setExportDestinationsError(undefined)
          return
        }
        setExportDestinationsError(loadError.message)
      },
    )
    return () => {
      active = false
    }
  }, [])

  return (
    <>
      <div hidden={showSettings}>
        <ArticleWorkspace
          articles={articles}
          client={client}
          error={error}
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
          exportScreen={(context) => (
            <ArticleExportContainer
              article={articles.find(({ id }) => id === context.articleId)}
              articlePulls={articlePulls}
              client={client}
              context={context}
              destinationError={exportDestinationsError}
              destinations={exportDestinations}
              fileSyncEnabled={fileSyncConfiguration?.enabled === true}
            />
          )}
          onCreateArticle={createArticle}
          onDuplicateArticle={duplicateArticle}
          onRestoreArticle={restoreArticle}
          onTrashArticle={trashArticle}
          onOpenArticle={(id) => {
            setExportSection(undefined)
            if (id === undefined) {
              void router.navigate({ to: '/' })
              return
            }
            void router.navigate({
              to: '/articles/$articleId',
              params: { articleId: id },
            })
          }}
          selectedArticleId={
            showSettings
              ? (retainedArticleId.current ?? null)
              : (articleId ?? null)
          }
          exportActive={exportActive}
          exportSection={exportSection}
          onOpenExport={(section) => {
            if (articleId !== undefined)
              exportHistoryArticleId.current = articleId
            setExportSection(section)
            if (articleId !== undefined) {
              void router.navigate({
                to: '/articles/$articleId/export',
                params: { articleId },
              })
            }
          }}
          onCloseExport={() => {
            if (articleId !== undefined) {
              if (exportHistoryArticleId.current === articleId) {
                router.history.back()
              } else {
                void router.navigate({
                  to: '/articles/$articleId',
                  params: { articleId },
                  replace: true,
                })
              }
            }
          }}
          onOpenSettings={() => {
            if (articleId !== undefined) retainedArticleId.current = articleId
            void router.navigate({ to: '/settings' })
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
      </div>
      {showSettings ? (
        <SettingsView
          fileSyncDirectory={
            fileSyncConfiguration?.enabled === true
              ? (fileSyncConfiguration.directory ?? '')
              : undefined
          }
          fileSyncConfigurationError={fileSyncConfigurationError}
          onBack={() => {
            void router.navigate({ to: '/' })
          }}
        />
      ) : null}
    </>
  )
}
