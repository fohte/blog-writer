import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticlePublishDiffView } from '#components/article-publish-diff-view'

const meta = {
  component: ArticlePublishDiffView,
  args: {
    lines: [
      { kind: 'removed', text: 'The previous paragraph described the draft.' },
      {
        kind: 'added',
        text: 'The updated paragraph describes the published article.',
      },
    ],
  },
} satisfies Meta<typeof ArticlePublishDiffView>

export default meta
type Story = StoryObj<typeof meta>

export const ChangedLines: Story = {
  name: 'the diff colors added and removed lines separately',
}

export const TagChanges: Story = {
  name: 'the GitHub diff renders changed tags as chips',
  args: {
    title: 'GitHub での変更',
    lines: [
      { kind: 'removed', text: 'sample-old', presentation: 'tag' },
      { kind: 'added', text: 'sample-new', presentation: 'tag' },
    ],
  },
}
