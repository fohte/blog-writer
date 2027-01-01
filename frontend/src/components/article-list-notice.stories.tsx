import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticleListNotice } from '#components/article-list-notice'

const meta = {
  component: ArticleListNotice,
  args: {
    message: '「A useful article」を複製できませんでした。',
    actionLabel: 'もう一度複製する',
    onAction: () => {},
  },
} satisfies Meta<typeof ArticleListNotice>

export default meta
type Story = StoryObj<typeof meta>

export const DuplicateFailed: Story = {
  name: 'the notice says an article could not be copied and offers to retry.',
}
