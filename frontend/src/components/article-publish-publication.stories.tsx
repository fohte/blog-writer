import type { Meta, StoryObj } from '@storybook/react-vite'

import type {
  ArticlePublication,
  PublicationFailureKind,
} from '#article/article-publication'
import { ArticlePublishPublication } from '#components/article-publish-publication'
import type { ArticleFileResponse } from '#lib/article-export-api'

const response: ArticleFileResponse = {
  path: 'posts/2032-04-09-sample-entry.md',
  content: '---\ntitle: Sample entry\n---\n\nSample text',
  sha: 'fictional-sha',
  updated_at: '2032-04-09T05:16:00Z',
  pull_request: {
    number: 14,
    url: 'https://github.com/example/blog/pull/14',
    state: 'open',
  },
  published: null,
}

function progress(
  overrides: Partial<ArticlePublication> = {},
): ArticlePublication {
  return {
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
    stage: 'reflection',
    checks_done: 0,
    checks_total: 0,
    waiting_for_generated_commits: false,
    failure: null,
    ...overrides,
  }
}

function failed(kind: PublicationFailureKind) {
  const details =
    kind === 'merge_rejected' ? 'A required review is missing.' : ''
  return progress({
    status: 'failed',
    stage: 'ci_wait',
    failure: {
      kind,
      details,
      paths: kind === 'unexpected_changes' ? ['src/site.config.ts'] : [],
      checks:
        kind === 'check_failure'
          ? [{ name: 'lint', url: 'https://ci.example.test/run/14' }]
          : [],
    },
  })
}

function failedCorrection(kind: PublicationFailureKind) {
  return {
    ...failed(kind),
    is_update: true,
    date_to_apply: '2032-04-09T05:16:00+09:00',
  }
}

const meta = {
  component: ArticlePublishPublication,
  args: {
    destinationId: 'sample-site',
    pathTemplate: 'posts/{date}-{slug}.md',
    articleUrlTemplate: 'https://blog.example.test/posts/{date}-{slug}',
    slug: 'sample-entry',
    response,
    remoteStatus: 'ready',
    initialCheck: false,
    hasChanges: false,
    canPublish: true,
    onPublish: () => undefined,
  },
} satisfies Meta<typeof ArticlePublishPublication>

export default meta
type Story = StoryObj<typeof meta>

export const Ready: Story = {
  name: 'the matching pull request is ready for production publication',
}

export const ChangedArticle: Story = {
  name: 'the article must be updated in its pull request first',
  args: { hasChanges: true, canPublish: false },
}

export const NoPullRequest: Story = {
  name: 'a pull request must be created before production publication',
  args: {
    response: { ...response, pull_request: null },
    canPublish: false,
  },
}

export const PublishedNeedsPullUpdate: Story = {
  name: 'the published article must be updated in its open pull request',
  args: {
    hasChanges: true,
    canPublish: false,
    response: {
      ...response,
      published: {
        path: 'posts/2032-04-09-sample-entry.md',
        date: '2032-04-09T05:16:00+09:00',
      },
    },
  },
}

export const PublishedReadyForCorrection: Story = {
  name: 'a matching correction pull request can be published without changing the first date',
  args: {
    hasChanges: false,
    canPublish: true,
    response: {
      ...response,
      published: {
        path: 'posts/2032-04-09-sample-entry.md',
        date: '2032-04-09T05:16:00+09:00',
      },
    },
  },
}

export const Checking: Story = {
  name: 'the second destination check is still running',
  args: { remoteStatus: 'checking', canPublish: false },
}

export const WaitingForArticleState: Story = {
  name: 'the publication state waits for an incomplete article check',
  args: {
    response: undefined,
    remoteStatus: 'idle',
    hasChanges: undefined,
    canPublish: false,
  },
}

export const CheckFailed: Story = {
  name: 'the second destination check failed while a publication failure remains',
  args: {
    remoteStatus: 'failed',
    canPublish: false,
    publication: failed('timeout'),
  },
}

export const Reflecting: Story = {
  name: 'the publication date and filename are being reflected in the pull request',
  args: { publication: progress() },
}

export const Starting: Story = {
  name: 'the ready publication remains visible while its request is pending',
  args: {
    requestPending: true,
    canPublish: true,
  },
}

export const WaitingForChecks: Story = {
  name: 'the publication waits for all five CI checks',
  args: {
    publication: progress({
      stage: 'ci_wait',
      checks_done: 3,
      checks_total: 5,
    }),
  },
}

export const WaitingWithoutCheckCount: Story = {
  name: 'CI is waiting before the server has reported a check count',
  args: {
    publication: progress({ stage: 'ci_wait' }),
  },
}

export const WaitingForGeneratedCommits: Story = {
  name: 'CI added commits and the publication waits for checks again',
  args: {
    publication: progress({
      stage: 'ci_wait',
      checks_done: 1,
      checks_total: 5,
      waiting_for_generated_commits: true,
    }),
  },
}

export const Merging: Story = {
  name: 'the pull request is ready to merge',
  args: {
    publication: progress({ stage: 'merge', checks_done: 5, checks_total: 5 }),
  },
}

export const UpdatingPublishedArticle: Story = {
  name: 'a correction keeps the original publication date and uses two stages',
  args: {
    publication: progress({
      is_update: true,
      date_to_apply: '2032-04-09T05:16:00+09:00',
      stage: 'ci_wait',
    }),
    response: {
      ...response,
      published: {
        path: 'posts/2032-04-09-sample-entry.md',
        date: '2032-04-09T05:16:00+09:00',
      },
    },
  },
}

export const UpdatingPublishedArticleWithoutDate: Story = {
  name: 'a correction without a stored date omits the publication date row',
  args: {
    publication: progress({
      is_update: true,
      date_to_apply: null,
      stage: 'ci_wait',
    }),
    response: {
      ...response,
      published: {
        path: 'posts/2032-04-09-sample-entry.md',
        date: null,
      },
    },
  },
}

export const Completed: Story = {
  name: 'the published article shows its permanent URL',
  args: {
    publication: progress({
      status: 'published',
      stage: 'merge',
      checks_done: 5,
      checks_total: 5,
    }),
    response: {
      ...response,
      pull_request: {
        number: 14,
        url: 'https://github.com/example/blog/pull/14',
        state: 'merged',
      },
      published: {
        path: 'posts/2032-04-09-sample-entry.md',
        date: '2032-04-09T05:16:00+09:00',
      },
    },
    hasChanges: false,
    canPublish: false,
  },
}

export const PublishedResponseChecking: Story = {
  name: 'all publication stages stay complete while the article file refreshes',
  args: {
    publication: progress({ status: 'published', stage: 'merge' }),
    refreshPending: true,
    remoteStatus: 'checking',
    canPublish: false,
    response,
  },
}

export const CheckFailure: Story = {
  name: 'failed CI checks include their log links',
  args: { publication: failed('check_failure'), canPublish: true },
}

export const UnexpectedChanges: Story = {
  name: 'unexpected paths are listed after publication stops',
  args: { publication: failed('unexpected_changes'), canPublish: false },
}

export const ArticleChanged: Story = {
  name: 'a changed pull request article must be updated before retrying',
  args: {
    publication: failed('article_changed'),
    hasChanges: true,
    canPublish: false,
  },
}

export const ArticleChangedDuringCheck: Story = {
  name: 'an article change failure stays visible during a later check',
  args: {
    publication: failed('article_changed'),
    remoteStatus: 'checking',
    hasChanges: undefined,
    canPublish: false,
  },
}

export const Conflict: Story = {
  name: 'a pull request conflict explains where it must be resolved',
  args: { publication: failed('conflict'), canPublish: true },
}

export const PullClosed: Story = {
  name: 'a closed pull request must be recreated before publication',
  args: {
    publication: failed('pull_closed'),
    response: { ...response, pull_request: null },
    canPublish: false,
  },
}

export const MergeRejected: Story = {
  name: 'the merge rejection details explain why GitHub refused it',
  args: { publication: failed('merge_rejected'), canPublish: true },
}

export const Timeout: Story = {
  name: 'a timed out publication can be retried as is',
  args: { publication: failed('timeout'), canPublish: true },
}

export const GitHubConnection: Story = {
  name: 'a GitHub connection failure can be retried as is',
  args: { publication: failed('git_hub_connection'), canPublish: true },
}

export const PublishedCheckFailure: Story = {
  name: 'a failed correction keeps the initial publication date',
  args: {
    publication: failedCorrection('check_failure'),
    canPublish: true,
    response: {
      ...response,
      published: {
        path: 'posts/2032-04-09-sample-entry.md',
        date: '2032-04-09T05:16:00+09:00',
      },
    },
  },
}

export const PublishedUnexpectedChanges: Story = {
  name: 'a published article still lists unexpected paths from a failed correction',
  args: {
    publication: failedCorrection('unexpected_changes'),
    canPublish: false,
    response: {
      ...response,
      published: {
        path: 'posts/2032-04-09-sample-entry.md',
        date: '2032-04-09T05:16:00+09:00',
      },
    },
  },
}

export const PublishedArticleChanged: Story = {
  name: 'a failed correction explains that its pull request article changed',
  args: {
    publication: failedCorrection('article_changed'),
    hasChanges: true,
    canPublish: false,
    response: {
      ...response,
      published: {
        path: 'posts/2032-04-09-sample-entry.md',
        date: '2032-04-09T05:16:00+09:00',
      },
    },
  },
}

export const PublishedConflict: Story = {
  name: 'a published article correction shows its pull request conflict',
  args: {
    publication: failedCorrection('conflict'),
    canPublish: true,
    response: {
      ...response,
      published: {
        path: 'posts/2032-04-09-sample-entry.md',
        date: '2032-04-09T05:16:00+09:00',
      },
    },
  },
}

export const PublishedPullClosed: Story = {
  name: 'a closed correction pull request leaves the published article intact',
  args: {
    publication: failedCorrection('pull_closed'),
    hasChanges: true,
    canPublish: false,
    response: {
      ...response,
      pull_request: {
        number: 13,
        url: 'https://github.com/example/blog/pull/13',
        state: 'merged',
      },
      published: {
        path: 'posts/2032-04-09-sample-entry.md',
        date: '2032-04-09T05:16:00+09:00',
      },
    },
  },
}

export const PublishedMergeRejected: Story = {
  name: 'a rejected correction merge includes the GitHub details',
  args: {
    publication: failedCorrection('merge_rejected'),
    canPublish: true,
    response: {
      ...response,
      published: {
        path: 'posts/2032-04-09-sample-entry.md',
        date: '2032-04-09T05:16:00+09:00',
      },
    },
  },
}

export const PublishedTimeout: Story = {
  name: 'a correction that timed out keeps its original publication date',
  args: {
    publication: failedCorrection('timeout'),
    canPublish: true,
    response: {
      ...response,
      published: {
        path: 'posts/2032-04-09-sample-entry.md',
        date: '2032-04-09T05:16:00+09:00',
      },
    },
  },
}

export const PublishedGitHubConnection: Story = {
  name: 'a correction can retry after a GitHub connection failure',
  args: {
    publication: failedCorrection('git_hub_connection'),
    canPublish: true,
    response: {
      ...response,
      published: {
        path: 'posts/2032-04-09-sample-entry.md',
        date: '2032-04-09T05:16:00+09:00',
      },
    },
  },
}
