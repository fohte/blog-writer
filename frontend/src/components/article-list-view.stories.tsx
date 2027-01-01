import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticleListView } from '#components/article-list-view'
import type { ArticlePulls } from '#hooks/use-article-pulls'
import type { Article, ArticleSummary } from '#lib/sync-client'

const emptyBody: (id: string) => string = () => ''
const noSummary: (id: string) => ArticleSummary | undefined = () => undefined
const noPull: ArticlePulls['read'] = () => undefined
const allOnDevice: (id: string) => boolean = () => true

const meta = {
  component: ArticleListView,
  args: {
    articles: [],
    statuses: {},
    searchQuery: '',
    bodySearch: { status: 'done', articleIds: [] },
    sortOrder: 'edited',
    offline: false,
    isArticleOnDevice: allOnDevice,
    requiresAuthentication: false,
    canCreate: true,
    readArticleBody: emptyBody,
    readArticleSummary: noSummary,
    readArticlePull: noPull,
    onSearchQueryChange: () => {},
    onRetryBodySearch: () => {},
    onSortOrderChange: () => {},
    onCreateArticle: () => {},
    onOpenArticle: () => {},
    onDuplicateArticle: () => {},
    onTrashArticle: () => {},
    onRestoreArticle: () => {},
    onLoginAgain: () => {},
  },
} satisfies Meta<typeof ArticleListView>

export default meta
type Story = StoryObj<typeof meta>

const articles: Article[] = [
  {
    id: 'article-a',
    title: 'A useful article',
    createdAt: Date.UTC(2026, 0, 15, 9),
  },
  {
    id: 'article-b',
    title: 'An unfinished draft',
    createdAt: Date.UTC(2026, 0, 16, 11),
  },
  {
    id: 'article-c',
    title: 'Notes on a weekend project',
    createdAt: Date.UTC(2025, 11, 3, 8),
    updatedAt: Date.UTC(2026, 0, 20, 8),
    syncFilePath: 'posts/weekend-project.md',
    syncFileStatus: 'external_changed',
  },
  {
    id: 'article-d',
    title: 'A draft that is syncing',
    createdAt: Date.UTC(2025, 10, 20, 8),
  },
]

const trashedArticle: Article = {
  id: 'article-e',
  title: 'A discarded draft',
  createdAt: Date.UTC(2025, 9, 1, 8),
  trashedAt: Date.UTC(2026, 0, 21, 8),
}

const statuses = {
  'article-a': 'synced',
  'article-b': 'unsynced',
  'article-d': 'syncing',
} as const

const runningArticle: Article = {
  id: 'article-f',
  title: 'A draft that is being published',
  createdAt: Date.UTC(2025, 8, 12, 8),
  exportDestinationId: 'sample-site',
  publication: {
    destination_id: 'sample-site',
    pull_number: 18,
    pull_url: 'https://github.com/example/site/pull/18',
    slug: 'draft-entry',
    date_to_apply: '2032-09-12T08:00:00+09:00',
    path: 'posts/2032-09-12-draft-entry.md',
    article_paths: ['posts/2032-09-12-draft-entry.md'],
    is_update: false,
    source_sha: 'fictional-source-sha',
    desired_content_sha256: 'fictional-content-sha256',
    started_at: Date.UTC(2032, 8, 12, 8),
    confirmed_commit: null,
    status: 'running',
    stage: 'ci_wait',
    checks_done: 2,
    checks_total: 4,
    waiting_for_generated_commits: false,
    failure: null,
  },
}

export const Empty: Story = {
  name: 'the list shows its empty state before any articles are created.',
}

export const LoadingArticles: Story = {
  name: 'the list shows a loading state while a deep link waits for its article index.',
  args: { loading: true, canCreate: false },
}

export const WithArticles: Story = {
  name: 'the list shows each title with its creation date and only the states that need attention, most recently edited first.',
  args: { articles, statuses },
}

export const PublicationRunning: Story = {
  name: 'the list marks an article whose publication is running.',
  args: { articles: [runningArticle] },
}

export const SortedByCreation: Story = {
  name: 'the list starts from the oldest article when sorted by creation.',
  args: { articles, statuses, sortOrder: 'created' },
}

const searchArgs = { articles, searchQuery: 'draft' }

export const SearchingBodies: Story = {
  name: 'the list shows the title matches while the server searches the bodies.',
  args: { ...searchArgs, bodySearch: { status: 'searching' } },
}

export const SearchResults: Story = {
  name: 'the list adds the body matches under the title matches.',
  args: {
    ...searchArgs,
    bodySearch: { status: 'done', articleIds: ['article-a', 'article-c'] },
  },
}

export const BodySearchFailed: Story = {
  name: 'the list offers to search again when the bodies could not be searched.',
  args: { ...searchArgs, bodySearch: { status: 'failed' } },
}

export const OfflineSearch: Story = {
  name: 'the list searches only the bodies on this device while offline.',
  args: {
    ...searchArgs,
    offline: true,
    readArticleBody: (id) =>
      id === 'article-c' ? 'A draft about the weekend.' : '',
  },
}

export const NoSearchResults: Story = {
  name: 'the list says that no article matches the search text.',
  args: { articles, statuses, searchQuery: 'absent' },
}

const summaries: Record<string, ArticleSummary> = {
  'article-a': {
    memoCount: 7,
    bodyIsEmpty: false,
    proposalCount: 5,
  },
  'article-b': {
    memoCount: 3,
    bodyIsEmpty: true,
    proposalCount: 0,
  },
  'article-c': {
    memoCount: 0,
    bodyIsEmpty: true,
    proposalCount: 0,
  },
  'article-d': {
    memoCount: 0,
    bodyIsEmpty: false,
    proposalCount: 2,
  },
}

export const WithSummaries: Story = {
  name: 'the list shows the suggestion count, the active memo count, and a missing body only on the rows they apply to.',
  args: { articles, readArticleSummary: (id) => summaries[id] },
}

export const WithPullRequests: Story = {
  name: 'the list shows the pull request state only on the rows that have one',
  args: {
    articles,
    readArticlePull: (_destinationId, articleId) =>
      articleId === 'article-a'
        ? {
            article_id: articleId,
            number: 14,
            state: 'open',
            url: 'https://github.com/example/site/pull/14',
            published: false,
          }
        : articleId === 'article-c'
          ? {
              article_id: articleId,
              number: 11,
              state: 'merged',
              url: 'https://github.com/example/site/pull/11',
              published: true,
            }
          : undefined,
  },
}

export const PublishedWithOpenPull: Story = {
  name: 'the list keeps the published status while a correction pull request is open.',
  args: {
    articles: [
      {
        id: 'article-a',
        title: 'A useful article',
        createdAt: Date.UTC(2026, 0, 15, 9),
      },
    ],
    readArticleSummary: () => ({
      memoCount: 0,
      bodyIsEmpty: false,
      proposalCount: 1,
    }),
    readArticlePull: () => ({
      article_id: 'article-a',
      number: 14,
      state: 'open',
      url: 'https://github.com/example/site/pull/14',
      published: true,
    }),
  },
}

export const SyncProgress: Story = {
  name: 'the list counts the synchronized articles while the rest are still in progress.',
  args: {
    articles,
    statuses: {
      'article-a': 'synced',
      'article-b': 'syncing',
      'article-c': 'syncing',
      'article-d': 'syncing',
    },
  },
}

export const WithTrash: Story = {
  name: 'the list leaves out trashed articles and links to the trash beside the count.',
  args: { articles: [...articles, trashedArticle], statuses },
}

export const OnlyTrash: Story = {
  name: 'the list keeps a link to the trash when every article is trashed.',
  args: { articles: [trashedArticle] },
}

export const LongTitle: Story = {
  name: 'the list wraps a long unbroken title inside its row.',
  args: {
    articles: [
      {
        id: 'article-a',
        title: 'Unbroken'.repeat(16),
        createdAt: Date.UTC(2026, 0, 15, 9),
      },
    ],
    statuses: { 'article-a': 'unsynced' },
  },
}

export const Offline: Story = {
  name: 'the list shows the offline status and a banner explaining that edits stay on this device.',
  args: {
    offline: true,
    articles: [
      {
        id: 'article-a',
        title: 'A useful article',
        createdAt: Date.UTC(2026, 0, 15, 9),
      },
    ],
  },
}

export const AuthenticationRequired: Story = {
  name: 'the list asks the writer to log in again when authentication expires.',
  args: { requiresAuthentication: true, canCreate: false },
}

export const WithError: Story = {
  name: 'the list shows an error when articles cannot be synchronized.',
  args: { error: 'Articles could not be synchronized.' },
}

export const DuplicatingArticle: Story = {
  name: 'the list marks the article whose copy is waiting for its content.',
  args: {
    articles,
    duplicatingIds: ['article-a'],
    readArticleSummary: (id) => summaries[id],
  },
}

export const CountsUnavailable: Story = {
  name: 'the list reports above the rows that the memo and suggestion counts could not be read.',
  args: { articles, onReloadCounts: () => {} },
}

export const DuplicateFailed: Story = {
  name: 'the list reports a copy that failed above the rows.',
  args: {
    articles,
    duplicateFailure: { id: 'article-a', title: 'A useful article' },
  },
}

export const OfflineWithUnavailableArticles: Story = {
  name: 'the offline list marks the articles that are not on this device.',
  args: {
    offline: true,
    articles,
    statuses,
    readArticleSummary: (id) => summaries[id],
    isArticleOnDevice: (id) => id === 'article-a',
  },
}
