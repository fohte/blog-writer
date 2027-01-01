import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticlePublishFeedback } from '#components/article-publish-feedback'

const meta = {
  component: ArticlePublishFeedback,
  args: {
    showImport: false,
    isDifferent: true,
    lines: [
      { kind: 'removed', text: 'An earlier fictional paragraph.' },
      { kind: 'added', text: 'A fictional paragraph from GitHub.' },
    ],
    changes: [],
    bodyChanges: [],
    choices: {},
    bodyChanged: false,
    imported: false,
    undoAvailable: false,
    canImport: false,
    checking: false,
    skipAction: 'update',
    expandedIds: [],
    frontmatterFields: [],
    publishedArticle: false,
    onChoose: () => undefined,
    onImport: () => undefined,
    onSkip: () => undefined,
    onUndo: () => undefined,
    onToggleExpanded: () => undefined,
  },
} satisfies Meta<typeof ArticlePublishFeedback>

export default meta
type Story = StoryObj<typeof meta>

export const ExistingDifference: Story = {
  name: 'the usual article difference stays visible',
  args: { canSkip: true },
}

export const GitHubImportDifference: Story = {
  name: 'GitHub changes appear with an import action',
  args: {
    showImport: true,
    canImport: true,
    changes: [
      {
        id: 'body:0',
        label: '本文',
        kind: 'body',
        githubValue: 'A fictional paragraph from GitHub.',
        bodyValue: 'An earlier fictional paragraph.',
        conflict: false,
      },
    ],
    canSkip: true,
  },
}
