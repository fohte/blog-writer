import type { Meta, StoryObj } from '@storybook/react-vite'

import type { ArticlePublication } from '#article/article-publication'
import { ArticlePublishPrStatus } from '#components/article-publish-pr-status'

const publication: ArticlePublication = {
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

const meta = {
  component: ArticlePublishPrStatus,
  args: {
    initialCheck: false,
    selectedDestinationId: 'sample-site',
    remoteStatus: 'ready',
    publicationRunning: false,
    hasChanges: false,
    updatedAt: '09:05',
    sameOpenPull: {
      number: 14,
      url: 'https://github.com/example/blog/pull/14',
      state: 'open',
    },
    contentOpen: false,
    onContentOpenChange: () => undefined,
    onRetry: () => undefined,
  },
} satisfies Meta<typeof ArticlePublishPrStatus>

export default meta
type Story = StoryObj<typeof meta>

export const InitialCheck: Story = {
  name: 'the initial destination and article comparison is in progress',
  args: {
    initialCheck: true,
    remoteStatus: 'checking',
    sameOpenPull: undefined,
  },
}

export const InitialCheckFailed: Story = {
  name: 'the initial comparison offers to check again after it fails',
  args: {
    initialCheck: true,
    remoteStatus: 'failed',
    checkError: '公開先を確認できませんでした。GitHub に接続できません。',
    sameOpenPull: undefined,
  },
}

export const MatchingPull: Story = {
  name: 'the matching pull request can be opened for review',
}

export const MergedPull: Story = {
  name: 'the matching pull request is already merged',
  args: {
    sameOpenPull: undefined,
    sameMergedPull: {
      number: 14,
      url: 'https://github.com/example/blog/pull/14',
      state: 'merged',
    },
  },
}

export const PublicationRunning: Story = {
  name: 'the publication locks the pull request while it runs',
  args: {
    publicationRunning: true,
    publication,
    sameOpenPull: undefined,
    hasChanges: undefined,
  },
}
