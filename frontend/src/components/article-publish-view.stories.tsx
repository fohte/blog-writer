import type { Meta, StoryObj } from '@storybook/react-vite'

import type { ArticlePublication } from '#article/article-publication'
import sampleOgpImageUrl from '#components/article-publish-ogp-image-fixture.svg?url'
import { ArticlePublishView } from '#components/article-publish-view'
import type { ExportDestination } from '#lib/article-export-api'

const destinations: ExportDestination[] = [
  {
    id: 'sample-site',
    repository: 'example/blog',
    base_branch: 'main',
    path_template: 'posts/{slug}.md',
    article_url_template: 'https://blog.example.test/posts/{slug}',
    format: 'markdown',
    frontmatter_template: 'title: {{ title }}\ndate: {{ date }}',
    frontmatter_fields: [
      { key: 'sample-summary', label: 'Summary', type: 'text' },
      { key: 'sample-tags', label: 'Topics', type: 'list' },
      { key: 'sample-cover', label: 'Cover', type: 'image' },
    ],
  },
  {
    id: 'alternate-site',
    repository: 'example/notes',
    base_branch: 'stable',
    path_template: 'content/{slug}.md',
    article_url_template: null,
    format: 'markdown',
    frontmatter_template: 'title: {{ title }}',
    frontmatter_fields: [],
  },
]

const destinationsWithoutFields = destinations.map((destination) => ({
  ...destination,
  frontmatter_fields: [],
}))

const openFile = {
  path: 'posts/sample-entry.md',
  content: '---\ntitle: "Sample entry"\ndate: 2032-04-09\n---\n\nOld body',
  sha: 'fictional-file-sha',
  updated_at: '2032-04-09T05:16:00Z',
  pull_request: {
    number: 14,
    url: 'https://github.com/example/blog/pull/14',
    state: 'open',
  },
  published: null,
} as const

const meta = {
  component: ArticlePublishView,
  args: {
    destinations: [...destinations],
    selectedDestinationId: 'sample-site',
    slug: 'sample-entry',
    frontmatter: 'title: {{ title }}\ndate: {{ date }}',
    frontmatterValues: {
      'sample-summary': 'A sample description',
      'sample-tags': ['sample-one', 'sample-two'],
      'sample-cover': undefined,
    },
    targetFrontmatter: 'title: "Sample entry"\ndate: 2032-04-09',
    response: openFile,
    changeLines: [
      { kind: 'removed', text: 'Old body' },
      { kind: 'added', text: 'Updated body' },
    ],
    hasChanges: true,
    remoteStatus: 'ready',
    canPublish: true,
    onDestinationChange: () => {},
    onSlugChange: () => true,
    onFrontmatterChange: () => {},
    onRetry: () => {},
    onContentOpenChange: () => {},
    onPublish: () => {},
    onStartPublication: () => {},
    onBackToArticle: () => {},
    onPreviewOgpRetry: () => {},
    onPreviewOgpImageLoad: () => {},
    onPreviewOgpImageError: () => {},
  },
} satisfies Meta<typeof ArticlePublishView>

export default meta
type Story = StoryObj<typeof meta>

export const Different: Story = {
  name: 'the article differs from the open pull request',
  args: {
    destinations: destinationsWithoutFields,
    frontmatter: 'title: "Sample entry"\ndate: 2032-04-09',
  },
}

const runningPublication: ArticlePublication = {
  destination_id: 'sample-site',
  pull_number: 14,
  pull_url: 'https://github.com/example/blog/pull/14',
  slug: 'sample-entry',
  date_to_apply: '2032-04-09T05:16:00+09:00',
  path: 'posts/2032-04-09-sample-entry.md',
  article_paths: ['posts/2032-04-09-sample-entry.md'],
  is_update: false,
  source_sha: 'fictional-source-sha',
  desired_content_sha256: 'fictional-content-sha256',
  started_at: 1_965_000_000_000,
  confirmed_commit: null,
  status: 'running',
  stage: 'ci_wait',
  checks_done: 2,
  checks_total: 4,
  waiting_for_generated_commits: false,
  failure: null,
}

export const PublishedDifferent: Story = {
  name: 'the published article differs from its open pull request',
  args: {
    publishedSlug: true,
    lockedDateLine: 'date: 2033-05-02T10:20:00Z',
    slug: 'sample-entry',
    frontmatter: 'title: {{ title }}\ndate: 2033-05-02T10:20:00Z',
    targetFrontmatter: 'title: "Sample entry"\ndate: 2033-05-02T10:20:00Z',
    response: {
      ...openFile,
      published: {
        path: 'posts/sample-entry.md',
        date: '2033-05-02T10:20:00Z',
      },
    },
  },
}

export const PublishedSame: Story = {
  name: 'the published article already matches its open pull request',
  args: {
    ...PublishedDifferent.args,
    changeLines: [],
    hasChanges: false,
  },
}

export const PublishedContents: Story = {
  name: 'the matching published article contents are open for review',
  args: {
    ...PublishedSame.args,
    contentOpen: true,
  },
}

export const PublishedWithoutDate: Story = {
  name: 'the published article has no initial publication date',
  args: {
    publishedSlug: true,
    response: {
      ...openFile,
      published: { path: 'posts/sample-entry.md', date: null },
    },
  },
}

export const TemplateFrontmatter: Story = {
  name: 'the frontmatter keeps its title and date markers',
  args: { destinations: destinationsWithoutFields },
}

export const StaticFrontmatter: Story = {
  name: 'the frontmatter has no template markers',
  args: {
    destinations: destinationsWithoutFields,
    frontmatter: 'title: "Release notes"\ndate: "2026-01-15"',
    targetFrontmatter: 'title: "Release notes"\ndate: "2026-01-15"',
  },
}

export const SlugOnlyDifference: Story = {
  name: 'the slug differs while the article lines stay the same',
  args: { changeLines: [], hasChanges: true },
}

export const SameAsOpenPull: Story = {
  name: 'the open pull request already matches the article',
  args: { changeLines: [], hasChanges: false },
}

export const SameAsOpenPullWithPreview: Story = {
  name: 'the matching pull request preview shows its OG image',
  args: {
    changeLines: [],
    hasChanges: false,
    preview: {
      status: 'ready',
      url: 'https://preview.example.test/sample-entry',
    },
    previewOgpState: { status: 'ready', imageUrl: sampleOgpImageUrl },
  },
}

export const OpenPullContents: Story = {
  name: 'the matching pull request contents are open for review',
  args: { changeLines: [], contentOpen: true, hasChanges: false },
}

export const MergedPull: Story = {
  name: 'the published article pull request is merged',
  args: {
    changeLines: [],
    hasChanges: false,
    response: {
      ...openFile,
      published: { path: 'posts/sample-entry.md', date: '2032-04-09' },
      pull_request: { ...openFile.pull_request, state: 'merged' },
    },
  },
}

export const MergedPullContents: Story = {
  name: 'the merged pull request contents stay open for review',
  args: {
    changeLines: [],
    contentOpen: true,
    hasChanges: false,
    response: {
      ...openFile,
      published: { path: 'posts/sample-entry.md', date: '2032-04-09' },
      pull_request: { ...openFile.pull_request, state: 'merged' },
    },
  },
}

export const PublicationRunning: Story = {
  name: 'the pull request stays locked while production publication runs',
  args: {
    publication: runningPublication,
    response: openFile,
    hasChanges: false,
    remoteStatus: 'ready',
    preview: {
      status: 'ready',
      url: 'https://preview.example.test/sample-entry',
    },
    previewOgpState: { status: 'ready', imageUrl: sampleOgpImageUrl },
  },
}

export const PublicationRunningDuringInitialCheck: Story = {
  name: 'publication progress stays visible during the initial destination check',
  args: {
    ...PublicationRunning.args,
    initialCheck: true,
    response: undefined,
    hasChanges: undefined,
    remoteStatus: 'checking',
  },
}

export const NoChangeWithoutPull: Story = {
  name: 'the article matches GitHub when no pull request is known',
  args: {
    changeLines: [],
    hasChanges: false,
    response: { ...openFile, pull_request: null },
  },
}

export const NewPullRequest: Story = {
  name: 'the new article is ready for its first pull request',
  args: {
    response: {
      ...openFile,
      path: null,
      content: null,
      sha: null,
      pull_request: null,
    },
    hasChanges: true,
    changeLines: [{ kind: 'added', text: 'Updated article body' }],
  },
}

export const NoDestination: Story = {
  name: 'no publishing destination has been selected',
  args: {
    destinations: [...destinations],
    selectedDestinationId: undefined,
    response: undefined,
    hasChanges: undefined,
    remoteStatus: 'idle',
    canPublish: false,
  },
}

export const DestinationSelectionOpen: Story = {
  name: 'the publishing destination list is open for selection',
  args: { destinationSelectionOpen: true },
}

export const UnavailableDestination: Story = {
  name: 'the saved publishing destination is unavailable',
  args: {
    selectedDestinationId: undefined,
    destinationUnavailable: true,
    response: undefined,
    hasChanges: undefined,
    remoteStatus: 'idle',
    canPublish: false,
  },
}

export const CheckingOnOpen: Story = {
  name: 'the article comparison starts when the screen opens',
  args: {
    response: undefined,
    hasChanges: undefined,
    remoteStatus: 'checking',
    initialCheck: true,
  },
}

export const CheckingAfterSlugChange: Story = {
  name: 'the changed slug is checked against the destination',
  args: {
    response: undefined,
    hasChanges: undefined,
    remoteStatus: 'checking',
  },
}

export const InitialCheckFailed: Story = {
  name: 'the initial destination check could not be completed',
  args: {
    response: undefined,
    hasChanges: undefined,
    remoteStatus: 'failed',
    initialCheck: true,
    checkError: '公開先を確認できませんでした。GitHub に接続できません。',
  },
}

export const CheckFailed: Story = {
  name: 'the destination check can be retried',
  args: {
    response: undefined,
    hasChanges: undefined,
    remoteStatus: 'failed',
    checkError: '公開先を確認できませんでした。',
  },
}

export const PreviewBuilding: Story = {
  name: 'the pull request preview is building',
  args: {
    preview: { status: 'building' },
  },
}

export const PreviewReady: Story = {
  name: 'the pull request preview is ready to open',
  args: {
    preview: {
      status: 'ready',
      url: 'https://preview.example.test/sample-entry',
    },
  },
}

export const PreviewReadyWithUncommittedChanges: Story = {
  name: 'the article has changes while its preview OG image is ready',
  args: {
    preview: {
      status: 'ready',
      url: 'https://preview.example.test/sample-entry',
    },
    previewOgpState: {
      status: 'ready',
      imageUrl: sampleOgpImageUrl,
    },
  },
}

export const PreviewFailed: Story = {
  name: 'the failed preview includes its CI log link',
  args: {
    preview: {
      status: 'failed',
      log_url: 'https://ci.example.test/logs/fictional-run',
    },
  },
}

export const PreviewFailedWithoutLog: Story = {
  name: 'the failed preview has no CI log link',
  args: { preview: { status: 'failed', log_url: null } },
}

export const Publishing: Story = {
  name: 'the pull request update is in progress',
  args: { actionBusy: true, canPublish: false },
}

export const PublishFailed: Story = {
  name: 'the pull request update shows its existing error',
  args: { actionError: 'PR を作成できませんでした: HTTP 500' },
}

export const BodyConversionFailed: Story = {
  name: 'the article body conversion shows its existing error',
  args: { bodyError: 'MDX に変換できませんでした。' },
}

export const MissingDate: Story = {
  name: 'the frontmatter explains the required path date',
  args: {
    destinations: [
      {
        id: 'sample-site',
        repository: 'example/blog',
        base_branch: 'main',
        path_template: 'posts/{date}-{slug}.md',
        article_url_template: 'https://blog.example.test/posts/{slug}',
        format: 'markdown',
        frontmatter_template: 'title: {{ title }}\ndate: {{ date }}',
        frontmatter_fields: [],
      },
    ],
    frontmatter: 'title: {{ title }}',
    targetFrontmatter: 'title: "Sample entry"',
    changeLines: [],
  },
}

export const PublishedTitleTemplate: Story = {
  name: 'the saved title marker explains its exported value',
  args: {
    destinations: destinationsWithoutFields,
    frontmatter: 'title: {{ title }}\ndate: "2026-01-15"',
    targetFrontmatter: 'title: "Sample entry"\ndate: "2026-01-15"',
  },
}
