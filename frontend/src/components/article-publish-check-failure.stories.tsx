import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticlePublishCheckFailure } from '#components/article-publish-check-failure'

const meta = {
  component: ArticlePublishCheckFailure,
  args: {
    message: '公開先を確認できませんでした。',
    onRetry: () => undefined,
  },
  title: 'ArticlePublishCheckFailure',
} satisfies Meta<typeof ArticlePublishCheckFailure>

export default meta
type Story = StoryObj<typeof meta>

export const Failed: Story = {
  name: '公開先を確認できないときに再確認ボタンを表示する',
}
