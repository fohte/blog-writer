import { EditorView } from '@codemirror/view'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { useEffect, useMemo } from 'react'
import * as Y from 'yjs'

import { addSource, getBody, setBody } from '#article/index'
import {
  type ArticleEditorPanel,
  ArticleEditorView,
  type ArticleEditorViewProps,
} from '#components/article-editor-view'
import { ArticleFileSyncBannerView } from '#components/article-file-sync-banner-view'
import { storedProposalExtension } from '#editor/stored-proposal-extension'

type StoryArgs = {
  layout: NonNullable<ArticleEditorViewProps['layout']>
  initialPanel: ArticleEditorPanel
  sources: boolean
  status: 'ready' | 'loading' | 'error'
  integrations: boolean
  showSyncIssue: boolean
  longOutline: boolean
  empty: boolean
  outlineMode: boolean
  phoneTypography: boolean
}

function ArticleEditorPreview({
  layout,
  initialPanel,
  sources,
  status,
  integrations,
  showSyncIssue,
  longOutline,
  empty,
  outlineMode,
  phoneTypography,
}: StoryArgs) {
  const doc = useMemo(() => {
    if (status !== 'ready') return undefined
    const nextDoc = new Y.Doc()
    if (empty) return nextDoc
    const articleBody = phoneTypography
      ? '# Main heading\n\n## Supporting heading\n\n### Short detail\n\nThis paragraph is shown in the article editor.\n\nA proposed paragraph starts here.\n'
      : longOutline
        ? Array.from(
            { length: 24 },
            (_, index) => `## Section ${String(index + 1)}`,
          ).join('\n')
        : '# A clear starting point\n\nWrite the article here.\n\n## A supporting section\n\nAdd details that support the main idea.\n'
    setBody(nextDoc, articleBody)
    if (phoneTypography) {
      const original = 'A proposed paragraph starts here.'
      const from = articleBody.indexOf(original)
      const proposal = new Y.Map<unknown>()
      proposal.set(
        'from',
        Y.relativePositionToJSON(
          Y.createRelativePositionFromTypeIndex(getBody(nextDoc), from, 1),
        ),
      )
      proposal.set(
        'to',
        Y.relativePositionToJSON(
          Y.createRelativePositionFromTypeIndex(
            getBody(nextDoc),
            from + original.length,
            -1,
          ),
        ),
      )
      proposal.set('original', original)
      proposal.set('replacement', 'This suggested wording is ready to review.')
      proposal.set('note', 'The paragraph has a clearer opening.')
      proposal.set('status', 'pending')
      proposal.set('createdAt', '2026-12-31T00:00:00.000Z')
      nextDoc
        .getMap<Y.Map<unknown>>('proposals')
        .set('phone-proposal', proposal)
    }
    if (sources)
      addSource(nextDoc, {
        id: 'story-source',
        kind: 'pasted',
        title: 'A reference',
        url: null,
        fileName: null,
        checkedAt: null,
      }).match(
        () => undefined,
        () => undefined,
      )
    return nextDoc
  }, [empty, longOutline, sources, status])

  useEffect(() => {
    if (!doc) return
    return () => {
      doc.destroy()
    }
  }, [doc])

  return (
    <div className={layout === 'mobile' ? 'mx-auto w-full max-w-sm' : 'w-full'}>
      <ArticleEditorView
        articleId="story-article"
        doc={doc}
        editorExtensions={
          doc && phoneTypography
            ? () => [storedProposalExtension(doc)]
            : integrations
              ? () => [EditorView.lineWrapping]
              : undefined
        }
        articleNotice={
          integrations
            ? () => (
                <ArticleFileSyncBannerView
                  canImport
                  onChangePath={() => {}}
                  onImport={() => {}}
                  onOverwrite={() => {}}
                  onShowDiff={() => {}}
                  onUndo={() => {}}
                  path="notes/example.md"
                  state="external_changed"
                />
              )
            : undefined
        }
        fileSync={
          integrations
            ? {
                configurationError: undefined,
                dialog: () => null,
                enabled: true,
              }
            : undefined
        }
        publish={{
          active: false,
          available: integrations,
          onClose: () => {},
          onOpen: () => {},
          screen: () => null,
        }}
        initialOutlineMode={outlineMode}
        initialPanel={initialPanel}
        layout={layout}
        onBack={() => {}}
        onSlugChange={() => true}
        onViewChange={integrations ? () => {} : undefined}
        onTitleChange={() => true}
        status={
          status === 'loading'
            ? { kind: 'loading' }
            : status === 'error'
              ? { kind: 'error', message: 'The article could not be opened.' }
              : undefined
        }
        sourcesPanel={
          sources ? (
            <section
              aria-label="Reference sources"
              className="flex flex-col gap-2"
            >
              <h2 className="text-xl font-semibold">Sources</h2>
              <p className="text-muted-foreground">
                Reference material appears here.
              </p>
            </section>
          ) : undefined
        }
        title={
          phoneTypography
            ? 'A longer title that wraps neatly on a phone screen'
            : 'A useful article'
        }
        slug="field-notes"
        syncStatus={showSyncIssue ? 'unsynced' : undefined}
        syncError={
          showSyncIssue ? 'Synchronization needs attention.' : undefined
        }
        requiresAuthentication={showSyncIssue}
        onLoginAgain={showSyncIssue ? () => {} : undefined}
      />
    </div>
  )
}

const meta = {
  title: 'Editor/ArticleEditorView',
  component: ArticleEditorPreview,
  args: {
    initialPanel: 'body',
    layout: 'desktop',
    sources: false,
    status: 'ready',
    integrations: false,
    showSyncIssue: false,
    longOutline: false,
    empty: false,
    outlineMode: false,
    phoneTypography: false,
  },
} satisfies Meta<StoryArgs>

export default meta
type Story = StoryObj<typeof meta>

export const Desktop: Story = {
  name: 'the desktop layout shows the outline, the article, and the memo tab side by side.',
}

export const DesktopWithIntegrations: Story = {
  name: 'the desktop layout shows the file synchronization notice with the sources tab open.',
  args: { integrations: true, sources: true, initialPanel: 'sources' },
}

export const DesktopSyncIssue: Story = {
  name: 'the desktop editor shows an unsynced article and reauthentication prompt.',
  args: { showSyncIssue: true },
}

export const DesktopLongOutline: Story = {
  name: 'the desktop layout scrolls a long outline within the left column.',
  args: { longOutline: true },
}

export const DesktopOutlineMode: Story = {
  name: 'outline mode replaces the article column with a wide list of editable headings.',
  args: { outlineMode: true },
}

export const TabletLongOutline: Story = {
  name: 'the tablet layout places a long outline above the article body',
  args: { layout: 'responsive', longOutline: true },
  globals: { viewport: { value: 'tablet' } },
  parameters: {
    viewport: {
      defaultViewport: 'tablet',
      viewports: {
        tablet: {
          name: 'Tablet',
          styles: { width: '900px', height: '800px' },
        },
      },
    },
  },
}

export const MobileArticle: Story = {
  name: 'the mobile layout shows the article full screen with the toolbar at the bottom.',
  args: { layout: 'mobile', initialPanel: 'body' },
}

export const MobileTypography: Story = {
  name: 'the phone article wraps its title and shows three heading levels and a body suggestion.',
  args: { layout: 'mobile', initialPanel: 'body', phoneTypography: true },
  tags: ['mobile-only'],
}

export const MobileMemo: Story = {
  name: 'the mobile memo screen covers the article and shows its empty state.',
  args: { layout: 'mobile', initialPanel: 'memo' },
}

export const MobileArticleWithIntegrations: Story = {
  name: 'the mobile article shows the file synchronization notice above its toolbar.',
  args: {
    integrations: true,
    layout: 'mobile',
    initialPanel: 'body',
  },
}

export const MobileOutline: Story = {
  name: 'the mobile outline screen covers the article with a way back to the body.',
  args: { layout: 'mobile', initialPanel: 'outline' },
}

export const MobileSources: Story = {
  name: 'the mobile sources screen shows the reference material.',
  args: {
    layout: 'mobile',
    initialPanel: 'sources',
    sources: true,
  },
}

export const Opening: Story = {
  name: 'the editor shows gray placeholder lines in the article column while the article opens.',
  args: { status: 'loading' },
}

export const OpenFailed: Story = {
  name: 'the editor shows an error when the article cannot be opened.',
  args: { status: 'error' },
}

export const EmptyArticle: Story = {
  name: 'the empty article invites the writer to write a memo.',
  args: { empty: true },
}
