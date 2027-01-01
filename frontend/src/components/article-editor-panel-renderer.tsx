import type { Extension } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import type { ReactNode, RefObject } from 'react'
import type * as Y from 'yjs'

import { ArticleBody } from '#components/article-body'
import type {
  ArticleEditorContext,
  ArticleEditorPanel,
  ArticleEditorViewProps,
} from '#components/article-editor-types'
import { ArticleOpening } from '#components/article-opening'
import type { MarkdownEditorHandle } from '#components/markdown-editor'
import { MarkdownEditor } from '#components/markdown-editor'
import { OutlineModeIntro } from '#components/outline-mode-intro'
import { useArticleMetadataProposals } from '#hooks/use-article-metadata-proposals'
import { uploadArticleImage } from '#lib/article-image-api'
import { MemoPanel } from '#memos/memo-panel'
import { ArticleOutline, type MoveHistory } from '#outline/index'

type MetadataProposals = ReturnType<typeof useArticleMetadataProposals>

type BodyPanelProps = {
  body: Y.Text | undefined
  belowSlug?: ReactNode | undefined
  doc: Y.Doc | undefined
  editorRef: RefObject<MarkdownEditorHandle | null>
  editorViewExtensions: Extension[]
  banners?: ReactNode | undefined
  fetchOgp: ArticleEditorViewProps['fetchOgp']
  history: MoveHistory | undefined
  isEmpty: boolean
  loading: boolean
  metadataProposals: MetadataProposals
  mobile: boolean
  opening: ArticleEditorViewProps['opening']
  onSlugChange: ArticleEditorViewProps['onSlugChange']
  onTitleChange: ArticleEditorViewProps['onTitleChange']
  onViewChange: (view: EditorView | null) => void
  onWriteMemo: () => void
  slugLocked: boolean
  publicationStatus: ArticleEditorViewProps['publicationStatus']
  slug: string | undefined
  title: string
}

export function renderArticleEditorBodyPanel({
  body,
  belowSlug,
  doc,
  editorRef,
  editorViewExtensions,
  banners,
  fetchOgp,
  history,
  isEmpty,
  loading,
  metadataProposals,
  mobile,
  opening,
  onSlugChange,
  onTitleChange,
  onViewChange,
  onWriteMemo,
  slugLocked,
  publicationStatus,
  slug,
  title,
}: BodyPanelProps): ReactNode {
  if (opening)
    return (
      <ArticleOpening
        banners={banners}
        mobile={mobile}
        title={title}
        {...opening}
      />
    )
  return (
    <ArticleBody
      empty={isEmpty}
      loading={loading}
      mobile={mobile}
      belowSlug={belowSlug}
      banners={banners}
      slugLocked={slugLocked}
      publicationStatus={
        publicationStatus === 'running' ? 'running' : undefined
      }
      onSlugChange={onSlugChange}
      onTitleChange={onTitleChange}
      slug={slug}
      titleProposal={metadataProposals.titleProposal}
      slugProposal={metadataProposals.slugProposal}
      slugMarkerProposal={metadataProposals.slugMarkerProposal}
      onNextSuggestion={metadataProposals.onNextSuggestion}
      onNextSlugSuggestion={metadataProposals.onNextSlugSuggestion}
      onWriteMemo={onWriteMemo}
      title={title}
    >
      {doc && body !== undefined && history ? (
        <div
          // On phones, the scroller extends past the text so the suggestion outline stays inside the page.
          className={
            mobile ? 'relative -mx-2.25 [&>[role=alert]]:mx-2.25' : 'relative'
          }
        >
          <MarkdownEditor
            ariaLabel="本文"
            // Desktop only: The negative margin offsets the editor's wide start padding, which holds the suggestion markers in the page margin.
            className={mobile ? 'min-h-96' : 'min-h-96 -ms-12'}
            extensions={editorViewExtensions}
            fetchOgp={fetchOgp}
            history={history}
            onViewChange={onViewChange}
            ref={editorRef}
            text={body}
            uploadArticleImage={uploadArticleImage}
          />
        </div>
      ) : null}
    </ArticleBody>
  )
}

type OutlinePanelProps = {
  context: ArticleEditorContext | undefined
  leaveOutlineMode: () => void
  selectedPanel: ArticleEditorPanel
  title: string
  view: EditorView | null
  writingOutline: boolean
}

export function renderArticleEditorOutlinePanel({
  context,
  leaveOutlineMode,
  selectedPanel,
  title,
  view,
  writingOutline,
}: OutlinePanelProps): ReactNode {
  const writing = writingOutline ? { onOpenBody: leaveOutlineMode } : undefined
  return (
    <>
      {writingOutline ? <OutlineModeIntro title={title} /> : null}
      {context && view ? (
        <ArticleOutline
          doc={context.doc}
          history={context.history}
          mobile={context.isMobile && selectedPanel === 'outline'}
          onHeadingSelected={() => {
            if (context.isMobile) context.closePanel()
          }}
          view={view}
          writing={writing}
        />
      ) : null}
    </>
  )
}

export function renderArticleEditorMemoPanel(
  doc: Y.Doc | undefined,
  mobile: boolean,
  onClose: () => void,
): ReactNode {
  return doc ? (
    <MemoPanel doc={doc} isMobile={mobile} onClose={onClose} />
  ) : null
}

export function renderArticleEditorSourcesPanel(
  sourcesPanel: ArticleEditorViewProps['sourcesPanel'],
  context: ArticleEditorContext | undefined,
): ReactNode {
  return typeof sourcesPanel === 'function'
    ? context
      ? sourcesPanel(context)
      : null
    : (sourcesPanel ?? null)
}

export function createArticleEditorPanelRenderer(
  contents: Record<ArticleEditorPanel, ReactNode>,
) {
  return (target: ArticleEditorPanel): ReactNode => contents[target]
}
