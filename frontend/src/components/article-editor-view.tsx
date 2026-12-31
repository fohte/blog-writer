import type { Extension } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { Tabs, TabsPanel } from '@fohte/ui/tabs'
import { err, ok } from 'neverthrow'
import { useEffect, useMemo, useRef, useState } from 'react'

import { getBody } from '#article/index'
import { ArticleBody } from '#components/article-body'
import { ArticleEditorActionsMenu } from '#components/article-editor-actions-menu'
import {
  getCachedEditorExtensions,
  getMoveHistory,
  useEmptyArticle,
  useSourceCount,
} from '#components/article-editor-document'
import { ArticleEditorHeader } from '#components/article-editor-header'
import { ArticleEditorMobileToolbar } from '#components/article-editor-mobile-toolbar'
import { ArticleEditorSidePanel } from '#components/article-editor-side-panel'
import {
  type ArticleEditorPanel,
  type ArticleEditorViewProps,
  EditorNotReadyError,
} from '#components/article-editor-types'
import { ArticleFileSyncDialog } from '#components/article-file-sync-dialog'
import { EditorStatusBarContainer } from '#components/editor-status-bar-container'
import type { MarkdownEditorHandle } from '#components/markdown-editor'
import { MarkdownEditor } from '#components/markdown-editor'
import { OutlineModeIntro } from '#components/outline-mode-intro'
import { ReauthenticationPrompt } from '#components/reauthentication-prompt'
import { OUTLINE_COLUMN_WIDTH } from '#components/resizable-side-column'
import {
  moveConflictExtension,
  suggestionActionsPresentation,
} from '#editor/index'
import { useArticleMetadataProposals } from '#hooks/use-article-metadata-proposals'
import {
  useDesktopViewport,
  useMobileViewport,
} from '#hooks/use-mobile-viewport'
import { useOutlineMode } from '#hooks/use-outline-mode'
import { useVisualViewportArea } from '#hooks/use-visual-viewport-area'
import { useWriteMemo } from '#hooks/use-write-memo'
import { uploadArticleImage } from '#lib/article-image-api'
import { MemoPanel } from '#memos/memo-panel'
import { useMemoSnapshot } from '#memos/use-memos'
import { ArticleOutline, createOutlineEditorExtension } from '#outline/index'

export type {
  ArticleEditorContext,
  ArticleEditorIntegrationProps,
  ArticleEditorPanel,
  ArticleEditorViewProps,
} from '#components/article-editor-types'

function isArticleEditorPanel(value: string): value is ArticleEditorPanel {
  return (
    value === 'memo' ||
    value === 'outline' ||
    value === 'body' ||
    value === 'sources'
  )
}

function isSidePanel(value: ArticleEditorPanel) {
  return value === 'memo' || value === 'sources'
}

const emptyExtensions: Extension[] = []
const nonMobileBodyTheme = EditorView.theme({
  '.cm-suggestion-marker': {
    right: 'calc(100% + 0.125rem)',
    fontSize: '12px',
    lineHeight: '16px',
    padding: '0 2px',
  },
})
// Keep the focus target at 16px because iOS Safari zooms smaller text on focus.
const mobileBodyTheme = EditorView.theme({
  '.cm-content.cm-content': { padding: '1rem 9px 4rem' },
  '.cm-line': { fontSize: '15px', lineHeight: '1.75' },
  '.cm-line.cm-md-heading-1': { fontSize: '20px', lineHeight: '1.45' },
  '.cm-line.cm-md-heading-2': { fontSize: '18px', lineHeight: '1.45' },
  '.cm-line.cm-md-heading-3': { fontSize: '16px', lineHeight: '1.45' },
  '.cm-suggestion-block': { fontSize: '15px', lineHeight: '1.75' },
  '.cm-suggestion-marker': {
    position: 'static',
    right: 'auto',
    top: 'auto',
    transform: 'none',
  },
  '.cm-suggestion-marker-block': { paddingBottom: '8px' },
  '.cm-suggestion-marker-block .cm-suggestion-marker': {
    display: 'block',
  },
})

export function ArticleEditorView({
  articleId,
  title,
  published = false,
  doc,
  status,
  layout = 'responsive',
  initialPanel = 'body',
  initialOutlineMode = false,
  editorExtensions,
  fetchOgp,
  articleNotice,
  fileSync,
  syncFilePath,
  syncFileStatus = 'unset',
  publish,
  belowSlug,
  sourcesPanel,
  onViewChange,
  syncStatus,
  syncedAt,
  syncError,
  requiresAuthentication = false,
  onLoginAgain,
  onTitleChange,
  slug,
  onSlugChange,
  onBack,
}: ArticleEditorViewProps) {
  const viewportIsMobile = useMobileViewport()
  const viewportIsDesktop = useDesktopViewport()
  const isMobile =
    layout === 'mobile' || (layout === 'responsive' && viewportIsMobile)
  const visibleArea = useVisualViewportArea()
  const mobileVisibleArea = isMobile ? visibleArea : undefined
  const [panel, setPanel] = useState<ArticleEditorPanel>(initialPanel)
  const [sourceDetailOpen, setSourceDetailOpen] = useState(false)
  const [fileSyncDialogOpen, setFileSyncDialogOpen] = useState(false)
  const writeMemo = useWriteMemo(setPanel)
  const { writingOutline, leaveOutlineMode } = useOutlineMode(
    initialOutlineMode,
    !isMobile,
  )
  const isEmpty = useEmptyArticle(doc)
  const sourceCount = useSourceCount(doc)
  const memos = useMemoSnapshot(doc)
  const memoCount = memos.filter(
    (memo) => memo.state.kind !== 'dismissed',
  ).length
  const history = doc ? getMoveHistory(doc) : undefined
  const body = doc ? getBody(doc) : undefined
  const [view, setView] = useState<EditorView | null>(null)
  const editorRef = useRef<MarkdownEditorHandle>(null)
  const editorViewRef = useRef<EditorView | null>(null)
  const suppliedExtensions =
    doc && history && editorExtensions
      ? getCachedEditorExtensions(doc, history, editorExtensions)
      : emptyExtensions
  const extensions = useMemo(
    () =>
      doc && history
        ? [
            moveConflictExtension(doc),
            createOutlineEditorExtension(history),
            ...(isMobile ? [suggestionActionsPresentation.of('sheet')] : []),
            ...suppliedExtensions,
          ]
        : [],
    [doc, history, isMobile, suppliedExtensions],
  )
  const metadataProposals = useArticleMetadataProposals({
    doc,
    title,
    slug,
    published,
    view,
    presentation: isMobile ? 'sheet' : 'inline',
    onTitleChange,
    onSlugChange,
  })
  // Kept apart from the memo above, which would recreate its extensions and drop their state.
  const editorViewExtensions = useMemo(
    () => [
      ...extensions,
      ...(isMobile ? [mobileBodyTheme] : [nonMobileBodyTheme]),
      metadataProposals.editorExtension,
    ],
    [extensions, isMobile, metadataProposals.editorExtension],
  )

  useEffect(() => {
    return () => {
      history?.destroy()
    }
  }, [history])

  const replaceBody = (value: string) => {
    if (!editorViewRef.current || !editorRef.current)
      return err(new EditorNotReadyError())
    editorRef.current.replaceBody(value)
    return ok(undefined)
  }

  const context =
    doc && history
      ? {
          articleId,
          doc,
          history,
          view,
          replaceBody,
          sourcesVisible: panel === 'sources',
          isMobile,
          onSourceDetailOpenChange: setSourceDetailOpen,
          closePanel: () => {
            setPanel('body')
          },
          openFileSyncDialog: () => {
            setFileSyncDialogOpen(true)
          },
          closeFileSyncDialog: () => {
            setFileSyncDialogOpen(false)
          },
        }
      : undefined
  const publishContent =
    publish?.active === true && context
      ? publish.screen({
          ...context,
          syncStatus,
          onBack: () => {
            publish.onClose()
          },
        })
      : undefined
  const fileSyncDialogContent =
    context && fileSync !== undefined ? (
      <ArticleFileSyncDialog
        onOpenChange={setFileSyncDialogOpen}
        open={fileSyncDialogOpen}
      >
        {fileSync.dialog(context)}
      </ArticleFileSyncDialog>
    ) : null
  const openPublish = publish?.onOpen ?? (() => {})

  const handleViewChange = (nextView: EditorView | null) => {
    editorViewRef.current = nextView
    setView(nextView)
    onViewChange?.(nextView)
  }

  const renderPanel = (target: ArticleEditorPanel) => {
    if (target === 'memo')
      return doc ? (
        <MemoPanel
          doc={doc}
          isMobile={isMobile}
          onClose={() => {
            setPanel('body')
          }}
        />
      ) : null
    if (target === 'outline') {
      if (!context || !view) return null
      const onHeadingSelected = () => {
        if (isMobile) setPanel('body')
      }
      const mobile = isMobile && selectedPanel === 'outline'
      const writing = writingOutline
        ? { onOpenBody: leaveOutlineMode }
        : undefined
      return (
        <ArticleOutline
          doc={context.doc}
          history={context.history}
          mobile={mobile}
          onHeadingSelected={onHeadingSelected}
          view={view}
          writing={writing}
        />
      )
    }
    if (target === 'sources')
      return typeof sourcesPanel === 'function'
        ? context
          ? sourcesPanel(context)
          : null
        : (sourcesPanel ?? null)
    return (
      <ArticleBody
        empty={isEmpty}
        loading={status?.kind === 'loading'}
        mobile={isMobile}
        belowSlug={belowSlug}
        published={published}
        onSlugChange={onSlugChange}
        onTitleChange={onTitleChange}
        slug={slug}
        titleProposal={metadataProposals.titleProposal}
        slugProposal={metadataProposals.slugProposal}
        slugMarkerProposal={metadataProposals.slugMarkerProposal}
        onNextSuggestion={metadataProposals.onNextSuggestion}
        onNextSlugSuggestion={metadataProposals.onNextSlugSuggestion}
        onWriteMemo={writeMemo}
        title={title}
      >
        {doc && body && history ? (
          <div
            // On phones, the scroller extends past the text so the suggestion outline stays inside the page.
            className={
              isMobile
                ? 'relative -mx-2.25 [&>[role=alert]]:mx-2.25'
                : 'relative'
            }
          >
            <MarkdownEditor
              ariaLabel="本文"
              // Desktop only: The negative margin offsets the editor's wide start padding, which holds the suggestion markers in the page margin.
              className={isMobile ? 'min-h-96' : 'min-h-96 -ms-12'}
              extensions={editorViewExtensions}
              fetchOgp={fetchOgp}
              history={history}
              onViewChange={handleViewChange}
              ref={editorRef}
              text={body}
              uploadArticleImage={uploadArticleImage}
            />
          </div>
        ) : null}
      </ArticleBody>
    )
  }

  const availablePanels: Array<{
    value: ArticleEditorPanel
    label: string
    count?: number
  }> = [
    { value: 'memo', label: 'メモ', count: memoCount },
    { value: 'outline', label: '構成' },
    { value: 'body', label: '本文' },
    ...(sourcesPanel == null
      ? []
      : [{ value: 'sources' as const, label: '資料', count: sourceCount }]),
  ]
  const sidePanels = availablePanels.filter(({ value }) => isSidePanel(value))
  const selectedPanel = availablePanels.some(({ value }) => value === panel)
    ? panel
    : 'body'
  const selectedSidePanel = sidePanels.some(({ value }) => value === panel)
    ? panel
    : 'memo'
  const sourceDetailVisible =
    selectedSidePanel === 'sources' && sourceDetailOpen
  const desktopPanelProps = isMobile
    ? {}
    : { hidden: false, inert: false, style: { display: 'block' } }
  return (
    <>
      {publishContent}
      {fileSyncDialogContent}
      {/* Hidden instead of unmounted so the editor keeps its undo history and can still take imported text. */}
      {/* On mobile the transform makes this the containing block of the fixed suggestion sheet, so the sheet follows it above the keyboard. */}
      <div
        className={`flex min-h-dvh flex-col ${isMobile ? 'h-dvh transform-gpu' : 'lg:h-dvh'}`}
        hidden={publishContent !== undefined}
        style={
          mobileVisibleArea
            ? {
                position: 'fixed',
                insetInline: 0,
                top: mobileVisibleArea.top,
                height: mobileVisibleArea.height,
                minHeight: 0,
              }
            : undefined
        }
      >
        <ArticleEditorHeader
          mobile={isMobile}
          mobilePanel={
            selectedPanel === 'body'
              ? undefined
              : {
                  title:
                    availablePanels.find(({ value }) => value === selectedPanel)
                      ?.label ?? '',
                  closeLabel: selectedPanel === 'outline' ? '本文へ' : '閉じる',
                  onClose: () => {
                    setPanel('body')
                  },
                }
          }
          actions={
            context ? (
              <ArticleEditorActionsMenu
                articleId={articleId}
                articleTitle={title}
                doc={context.doc}
                fileSyncConfigurationError={fileSync?.configurationError}
                fileSyncEnabled={fileSync?.enabled ?? false}
                mobile={isMobile}
                onOpenFileSyncDialog={context.openFileSyncDialog}
                onOpenPublish={openPublish}
                publishAvailable={publish?.available ?? false}
                syncFilePath={syncFilePath}
                syncFileStatus={syncFileStatus}
              />
            ) : null
          }
          onBack={onBack}
          syncStatus={syncStatus}
          title={title}
        />
        <div className="flex flex-col gap-2 border-b border-border px-4 py-3 text-sm empty:hidden">
          {status?.kind === 'error' ? (
            <p className="text-destructive" role="alert">
              {status.message}
            </p>
          ) : null}
          {syncError !== undefined ? (
            <p className="text-destructive" role="alert">
              {syncError}
            </p>
          ) : null}
          {requiresAuthentication && onLoginAgain ? (
            <ReauthenticationPrompt onLoginAgain={onLoginAgain} />
          ) : null}
          {context ? articleNotice?.(context) : null}
        </div>

        <Tabs
          onValueChange={(value) => {
            const nextValue: unknown = value
            if (
              typeof nextValue === 'string' &&
              isArticleEditorPanel(nextValue)
            )
              setPanel(nextValue)
          }}
          // The tabs root wraps the columns, so it must not break the page's flex column that lets each column scroll on its own.
          style={{ display: 'contents' }}
          value={isMobile ? selectedPanel : selectedSidePanel}
        >
          <div
            className={`flex flex-col ${isMobile ? 'min-h-0 flex-1 overflow-y-auto' : 'lg:min-h-0 lg:flex-1 lg:flex-row'}`}
          >
            <nav
              aria-label="構成"
              className={
                isMobile
                  ? ''
                  : writingOutline
                    ? 'min-w-0 border-b border-border lg:flex-1 lg:overflow-y-auto lg:border-b-0'
                    : 'border-b border-border lg:shrink-0 lg:overflow-y-auto lg:border-r lg:border-b-0'
              }
              style={
                isMobile || !viewportIsDesktop || writingOutline
                  ? undefined
                  : { width: OUTLINE_COLUMN_WIDTH }
              }
            >
              <TabsPanel {...desktopPanelProps} keepMounted value="outline">
                <div
                  className={
                    isMobile
                      ? 'p-4'
                      : writingOutline
                        ? 'mx-auto max-w-180 px-8 py-10'
                        : 'px-3 py-5'
                  }
                >
                  {writingOutline ? <OutlineModeIntro title={title} /> : null}
                  {renderPanel('outline')}
                </div>
              </TabsPanel>
            </nav>
            {/* Hidden instead of unmounted because the outline edits the article through this editor. */}
            <main
              className={`min-w-0 ${isMobile ? '' : 'lg:flex-1 lg:overflow-y-auto'}`}
              hidden={writingOutline}
            >
              <TabsPanel {...desktopPanelProps} keepMounted value="body">
                <div
                  className={isMobile ? 'py-5' : 'px-8 py-6 lg:pt-10 lg:pb-24'}
                >
                  {renderPanel('body')}
                </div>
              </TabsPanel>
            </main>
            <ArticleEditorSidePanel
              isMobile={isMobile}
              memoContent={renderPanel('memo')}
              panels={sidePanels}
              sourceDetailVisible={sourceDetailVisible}
              sourcesContent={
                sourcesPanel == null ? undefined : renderPanel('sources')
              }
              writingOutline={writingOutline}
            />
          </div>
        </Tabs>
        {!isMobile ? (
          <EditorStatusBarContainer
            doc={doc}
            syncStatus={syncStatus}
            syncedAt={syncedAt}
          />
        ) : selectedPanel === 'body' && context && view ? (
          <ArticleEditorMobileToolbar
            history={context.history}
            onShowMemo={() => {
              setPanel('memo')
            }}
            onShowSources={
              sourcesPanel == null
                ? undefined
                : () => {
                    setPanel('sources')
                  }
            }
            onShowOutline={() => {
              setPanel('outline')
            }}
            view={view}
          />
        ) : null}
      </div>
    </>
  )
}
