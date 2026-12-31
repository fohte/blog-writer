import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticlePublishView } from '#components/article-publish-view'
import type { ExportDestination } from '#lib/article-export-api'

const destination: ExportDestination = {
  id: 'sample-site',
  repository: 'example/site',
  base_branch: 'main',
  path_template: 'posts/{slug}.md',
  article_url_template: null,
  format: 'markdown',
  frontmatter_template: 'title: {{ title }}\ndate: {{ date }}',
  frontmatter_fields: [],
}
const destinations = [destination]
const multipleDestinations: ExportDestination[] = [
  destination,
  {
    id: 'another-site',
    repository: 'example/another-site',
    base_branch: 'release',
    path_template: 'content/{slug}.md',
    article_url_template: null,
    format: 'markdown',
    frontmatter_template: 'title: {{ title }}',
    frontmatter_fields: [],
  },
]

const meta = {
  component: ArticlePublishView,
  args: {
    destinations: [...destinations],
    selectedDestinationId: 'sample-site',
    slug: 'sample-post',
    frontmatter: 'title: {{ title }}\ndate: {{ date }}',
    resolvedFrontmatter: 'title: "Sample article"\ndate: "2026-01-15"',
    onDestinationChange: () => {},
    onSlugChange: () => true,
    onFrontmatterChange: () => {},
    onShowDiff: () => {},
    onPublish: () => {},
  },
} satisfies Meta<typeof ArticlePublishView>

export default meta
type Story = StoryObj<typeof meta>

export const Incomplete: Story = {
  name: 'the article has no publishing details yet',
  args: {
    destinations: [...multipleDestinations],
    selectedDestinationId: undefined,
    slug: '',
    frontmatter: '',
    resolvedFrontmatter: '',
  },
}

export const TemplateFrontmatter: Story = {
  name: 'the frontmatter keeps its title and date markers',
}

export const StaticFrontmatter: Story = {
  name: 'the frontmatter has no template markers',
  args: {
    frontmatter: 'title: "Release notes"\ndate: "2026-01-15"',
    resolvedFrontmatter: 'title: "Release notes"\ndate: "2026-01-15"',
  },
}

export const MissingDestination: Story = {
  name: 'the saved publishing destination is no longer available',
  args: {
    destinationUnavailable: true,
    selectedDestinationId: undefined,
  },
}

export const DiffReady: Story = {
  name: 'the existing file is ready to publish after review',
  args: {
    canPublish: true,
    diff: {
      original: 'title: "Sample article"\n\nOld body',
      modified: 'title: "Sample article"\n\nUpdated body',
      added: 1,
      removed: 1,
      fetchedAt: Date.UTC(2026, 0, 15, 7, 16),
    },
  },
}

export const NewFile: Story = {
  name: 'the new file has no original content',
  args: {
    canPublish: true,
    diff: {
      original: '',
      modified: 'title: "Sample article"\n\nNew body',
      added: 3,
      removed: 0,
      fetchedAt: Date.UTC(2026, 0, 15, 7, 16),
    },
  },
}

export const DateBasedPath: Story = {
  name: 'the path uses the publication date from frontmatter',
  args: {
    destinations: [
      {
        ...destination,
        path_template: 'posts/{date}-{slug}.md',
      },
    ],
    slug: 'sample-post',
    frontmatter: 'title: {{ title }}\ndate: {{ date }}',
    resolvedFrontmatter: 'title: "Sample article"\ndate: 2031-04-07',
  },
}

export const UnsetSlug: Story = {
  name: 'the unset slug stays open for its first value',
  args: {
    slug: '',
  },
}

export const InvalidSlug: Story = {
  name: 'the saved slug explains which characters are allowed',
  args: {
    slug: 'sample post',
  },
}

export const MissingDate: Story = {
  name: 'the frontmatter explains when its date cannot be read',
  args: {
    destinations: [
      {
        ...destination,
        path_template: 'posts/{date}-{slug}.md',
      },
    ],
    frontmatter: 'title: {{ title }}',
    resolvedFrontmatter: 'title: "Sample article"',
  },
}

export const SlugDateWithoutFrontmatterDate: Story = {
  name: 'a date-prefixed slug supplies the path date',
  args: {
    destinations: [
      {
        ...destination,
        path_template: 'posts/{date}-{slug}.md',
      },
    ],
    frontmatter: 'title: {{ title }}',
    resolvedFrontmatter: 'title: "Sample article"',
    slug: '2031-04-07-sample-post',
  },
}

export const OpenPullRequest: Story = {
  name: 'the reviewed diff will be added to the open pull request',
  args: {
    canPublish: true,
    diff: {
      original: 'title: "Sample article"\n\nOld body',
      modified: 'title: "Sample article"\n\nUpdated body',
      added: 1,
      removed: 1,
      fetchedAt: Date.UTC(2026, 0, 15, 7, 16),
    },
    openPull: {
      article_id: 'sample-article',
      number: 14,
      state: 'open',
      url: 'https://github.com/example/site/pull/14',
      published: false,
    },
  },
}

export const RequestingDiff: Story = {
  name: 'the destination comparison is in progress',
  args: { busyAction: 'diff' },
}

export const Publishing: Story = {
  name: 'the pull request is being created',
  args: { busyAction: 'publish' },
}

export const Published: Story = {
  name: 'the published pull request link is available',
  args: {
    canPublish: false,
    publishedUrl: 'https://github.com/example/site/pull/12',
  },
}

export const PublishedTitleTemplate: Story = {
  name: 'the saved title marker explains its exported value',
  args: {
    frontmatter: 'title: {{ title }}\ndate: "2026-01-15"',
    resolvedFrontmatter: 'title: "Sample article"\ndate: "2026-01-15"',
    canPublish: false,
    publishedUrl: 'https://github.com/example/site/pull/12',
  },
}

export const Error: Story = {
  name: 'the publish request shows an error',
  args: {
    error: 'PR を作成できませんでした: HTTP 500',
  },
}

export const Conflict: Story = {
  name: 'the updated destination file is ready for review again',
  args: {
    canPublish: true,
    diff: {
      original: 'title: "Sample article"\n\nNew destination body',
      modified: 'title: "Sample article"\n\nUpdated body',
      added: 1,
      removed: 1,
      fetchedAt: Date.UTC(2026, 0, 15, 7, 16),
    },
    error: '公開先のファイルが変更されています。最新の差分を取り直しました。',
  },
}
