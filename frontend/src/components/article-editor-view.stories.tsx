import { EditorView } from '@codemirror/view'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { http, HttpResponse } from 'msw'
import { useEffect, useMemo } from 'react'
import * as Y from 'yjs'

import { addSource, getBody, setBody } from '#article/index'
import {
  type ArticleEditorPanel,
  ArticleEditorView,
  type ArticleEditorViewProps,
} from '#components/article-editor-view'
import { ArticleFileSyncBannerView } from '#components/article-file-sync-banner-view'
import { ArticleInfoFields } from '#components/article-info-fields'
import { storedProposalExtension } from '#editor/stored-proposal-extension'
import type { ExportDestination } from '#lib/article-export-api'
import type { Article } from '#lib/sync-client'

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
  showArticleInfo: boolean
  published: boolean
}

const articleInfoDestination: ExportDestination = {
  id: 'sample-site',
  repository: 'example/site',
  base_branch: 'main',
  path_template: 'posts/{slug}.md',
  article_url_template: null,
  format: 'markdown',
  frontmatter_template:
    'sample-summary: {{ title }}\nsample-labels: []\nsample-image: null',
  frontmatter_fields: [
    { key: 'sample-summary', label: 'Summary', type: 'text' },
    { key: 'sample-labels', label: 'Labels', type: 'list' },
    { key: 'sample-image', label: 'Cover', type: 'image' },
  ],
}

const articleInfoArticle: Article = {
  id: 'sample-article',
  createdAt: 0,
  title: 'A useful article',
  exportDestinationId: 'sample-site',
  exportFrontmatter:
    "sample-summary: 'この記事の背景と手順を整理し、設計で迷った点や確認した結果をまとめます。あわせて、実装の進め方と次に見直す点も記録します。'\nsample-labels:\n  - 'sample-one'\n  - 'sample-two'\nsample-image: 'sample-file.svg'\n",
}

const articleInfoImage =
  'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="240" height="126"%3E%3Crect width="240" height="126" fill="%23101010"/%3E%3Cpath d="M32 92 90 40l38 34 28-22 52 40" fill="none" stroke="%23fafafa" stroke-width="3"/%3E%3C/svg%3E'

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
  showArticleInfo,
  published,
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
        belowSlug={
          showArticleInfo ? (
            <ArticleInfoFields
              article={articleInfoArticle}
              destinations={[articleInfoDestination]}
              destinationState="loaded"
              onOpenPublish={() => {}}
              onRetryDestinations={() => {}}
              onSaveField={() => false}
            />
          ) : undefined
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
          available: integrations || showArticleInfo,
          onClose: () => {},
          onOpen: () => {},
          screen: () => null,
        }}
        published={published}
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
    showArticleInfo: false,
    published: false,
  },
  parameters: {
    msw: [
      http.get(
        '/api/export/:destinationId/frontmatter-fields/:key/images',
        () =>
          HttpResponse.json({
            directory: 'sample/assets',
            images: [{ name: 'sample-file.svg', url: articleInfoImage }],
          }),
      ),
    ],
  },
} satisfies Meta<StoryArgs>

export default meta
type Story = StoryObj<typeof meta>

export const Desktop: Story = {
  name: 'the desktop layout shows the outline, the article, and the memo tab side by side.',
}

export const DesktopWithArticleInfo: Story = {
  name: 'the desktop editor shows article information below the slug.',
  args: { showArticleInfo: true },
  tags: ['desktop-only'],
}

export const DesktopPublishedWithArticleInfo: Story = {
  name: 'the desktop editor keeps article information below a published slug.',
  args: { published: true, showArticleInfo: true },
  tags: ['desktop-only'],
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

export const MobileArticleWithInfo: Story = {
  name: 'the phone editor shows article information below the slug.',
  args: { layout: 'mobile', initialPanel: 'body', showArticleInfo: true },
  tags: ['mobile-only'],
}

export const MobilePublishedWithArticleInfo: Story = {
  name: 'the phone editor keeps article information below a published slug.',
  args: {
    initialPanel: 'body',
    layout: 'mobile',
    published: true,
    showArticleInfo: true,
  },
  tags: ['mobile-only'],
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
