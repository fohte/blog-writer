import type { Extension } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import type { Dispatch, ReactNode, RefObject, SetStateAction } from 'react'
import type * as Y from 'yjs'

import { ArticleBody } from '#components/article-body'
import type {
  ArticleEditorContext,
  ArticleEditorPanel,
  ArticleEditorViewProps,
} from '#components/article-editor-types'
import type { MarkdownEditorHandle } from '#components/markdown-editor'
import { MarkdownEditor } from '#components/markdown-editor'
import { OutlineModeIntro } from '#components/outline-mode-intro'
import { useArticleMetadataProposals } from '#hooks/use-article-metadata-proposals'
import { uploadArticleImage } from '#lib/article-image-api'
import { MemoPanel } from '#memos/memo-panel'
import { ArticleOutline, type MoveHistory } from '#outline/index'

type MetadataProposals = ReturnType<typeof useArticleMetadataProposals>

type RendererProps = {
  body: Y.Text | undefined
  context: ArticleEditorContext | undefined
  doc: Y.Doc | undefined
  editorRef: RefObject<MarkdownEditorHandle | null>
  editorViewExtensions: Extension[]
  fetchOgp: ArticleEditorViewProps['fetchOgp']
  history: MoveHistory | undefined
  isEmpty: boolean
  loading: boolean
  metadataProposals: MetadataProposals
  mobile: boolean
  onSlugChange: ArticleEditorViewProps['onSlugChange']
  onTitleChange: ArticleEditorViewProps['onTitleChange']
  onViewChange: (view: EditorView | null) => void
  onWriteMemo: () => void
  published: boolean
  publicationStatus: 'running' | 'failed' | undefined
  selectedPanel: ArticleEditorPanel
  setPanel: Dispatch<SetStateAction<ArticleEditorPanel>>
  slug: string | undefined
  sourcesPanel: ArticleEditorViewProps['sourcesPanel']
  title: string
  view: EditorView | null
  writingOutline: boolean
  leaveOutlineMode: () => void
}

export function createArticleEditorPanelRenderer(props: RendererProps) {
  const {
    body,
    context,
    doc,
    editorRef,
    editorViewExtensions,
    fetchOgp,
    history,
    isEmpty,
    loading,
    metadataProposals,
    mobile,
    onSlugChange,
    onTitleChange,
    onViewChange,
    onWriteMemo,
    published,
    publicationStatus,
    selectedPanel,
    setPanel,
    slug,
    sourcesPanel,
    title,
    view,
    writingOutline,
    leaveOutlineMode,
  } = props

  return (target: ArticleEditorPanel): ReactNode => {
    if (target === 'memo')
      return doc ? (
        <MemoPanel
          doc={doc}
          isMobile={mobile}
          onClose={() => {
            setPanel('body')
          }}
        />
      ) : null
    if (target === 'outline') {
      if (!context || !view) return null
      const onHeadingSelected = () => {
        if (mobile) setPanel('body')
      }
      const outlineMobile = mobile && selectedPanel === 'outline'
      const writing = writingOutline
        ? { onOpenBody: leaveOutlineMode }
        : undefined
      return (
        <>
          {writingOutline ? <OutlineModeIntro title={title} /> : null}
          <ArticleOutline
            doc={context.doc}
            history={context.history}
            mobile={outlineMobile}
            onHeadingSelected={onHeadingSelected}
            view={view}
            writing={writing}
          />
        </>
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
        loading={loading}
        mobile={mobile}
        published={published}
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
}
