import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticleListRow } from '#components/article-list-row'

const meta = {
  component: ArticleListRow,
  decorators: [
    (Story) => (
      <ul className="border-t border-border">
        <Story />
      </ul>
    ),
  ],
  args: {
    title: 'A useful article',
    createdAt: Date.UTC(2026, 0, 15, 9),
    summary: { memoCount: 7, bodyIsEmpty: false, proposalCount: 5 },
    onOpen: () => {},
    onDuplicate: () => {},
    onTrash: () => {},
  },
} satisfies Meta<typeof ArticleListRow>

export default meta
type Story = StoryObj<typeof meta>

export const WithSummary: Story = {
  name: 'the row shows the suggestion count and the memo count.',
}

export const Duplicating: Story = {
  name: 'the row says a copy is in progress in place of its counts.',
  args: { duplicating: true },
}

export const Unavailable: Story = {
  name: 'the row is dimmed and says the article cannot be opened, without its counts.',
  args: { unavailable: true, publicationLabel: '公開済み' },
}
