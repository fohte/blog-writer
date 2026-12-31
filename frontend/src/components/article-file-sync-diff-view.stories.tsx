import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticleFileSyncDiffView } from '#components/article-file-sync-diff-view'

const meta = {
  component: ArticleFileSyncDiffView,
  args: {
    modified: `# Research notes

This paragraph was updated in the article body.
An additional sentence is now part of the body.`,
    original: `# Research notes

This paragraph changed in the synchronized file.
`,
  },
} satisfies Meta<typeof ArticleFileSyncDiffView>

export default meta
type Story = StoryObj<typeof meta>

export const ChangedLines: Story = {
  name: 'the diff shows only changed file and article lines',
}
