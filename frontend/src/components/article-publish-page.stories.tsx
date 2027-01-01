import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticlePublishPage } from '#components/article-publish-page'
import { ArticlePublishView } from '#components/article-publish-view'
import type { ExportDestination } from '#lib/article-export-api'

const destinations: ExportDestination[] = [
  {
    id: 'sample-site',
    repository: 'example/blog',
    base_branch: 'main',
    path_template: 'posts/{slug}.md',
    article_url_template: null,
    format: 'markdown',
    frontmatter_template: 'title: {{ title }}',
    frontmatter_fields: [
      { key: 'sample-summary', label: 'Summary', type: 'text' },
    ],
  },
]

const publishForm = (
  <ArticlePublishView
    destinations={destinations}
    frontmatter="title: {{ title }}"
    frontmatterValues={{ 'sample-summary': undefined }}
    targetFrontmatter={'title: "Sample article"'}
    response={{
      path: 'posts/sample-post.md',
      content: '---\ntitle: "Sample article"\n---\n\nOld body',
      sha: 'fictional-sha',
      updated_at: '2032-04-09T05:16:00Z',
      pull_request: {
        number: 14,
        url: 'https://github.com/example/blog/pull/14',
        state: 'open',
      },
      published: null,
    }}
    changeLines={[
      { kind: 'removed', text: 'Old body' },
      { kind: 'added', text: 'Updated body' },
    ]}
    hasChanges={true}
    remoteStatus="ready"
    canPublish={true}
    onDestinationChange={() => {}}
    onFrontmatterChange={() => {}}
    onPublish={() => {}}
    onStartPublication={() => {}}
    onRetry={() => {}}
    onPreviewOgpRetry={() => {}}
    onPreviewOgpImageLoad={() => {}}
    onPreviewOgpImageError={() => {}}
    onContentOpenChange={() => {}}
    onSlugChange={() => true}
    onBackToArticle={() => {}}
    selectedDestinationId="sample-site"
    slug="sample-post"
  />
)

const meta = {
  title: 'Editor/ArticlePublishPage',
  component: ArticlePublishPage,
  args: {
    articleTitle: 'A sample article',
    mobile: false,
    syncStatus: 'synced',
    onBack: () => {},
    onRetryDestinations: () => {},
  },
} satisfies Meta<typeof ArticlePublishPage>

export default meta
type Story = StoryObj<typeof meta>

export const Desktop: Story = {
  name: 'the desktop publish page keeps its header and publish heading.',
  args: { children: publishForm },
  tags: ['desktop-only'],
}

export const EmptyDestinations: Story = {
  name: 'the page shows only its header and heading without destinations.',
  args: { children: null },
  tags: ['desktop-only'],
}

export const DestinationError: Story = {
  name: 'the page offers to reload destinations after a request fails.',
  args: { destinationError: true },
  tags: ['desktop-only'],
}

export const Mobile: Story = {
  name: 'the mobile publish page uses its compact header and spacing.',
  args: {
    mobile: true,
    children: publishForm,
  },
  tags: ['mobile-only'],
  decorators: [
    (Story) => (
      <div className="w-full max-w-97.5">
        <Story />
      </div>
    ),
  ],
}

export const MobileDestinationError: Story = {
  name: 'the mobile page offers to reload destinations after a request fails.',
  args: { destinationError: true, mobile: true },
  tags: ['mobile-only'],
  decorators: [
    (Story) => (
      <div className="w-full max-w-97.5">
        <Story />
      </div>
    ),
  ],
}
