import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticleBodySkeleton } from '#components/article-body-skeleton'

const meta = {
  title: 'Editor/ArticleBodySkeleton',
  component: ArticleBodySkeleton,
} satisfies Meta<typeof ArticleBodySkeleton>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: 'gray placeholder lines stand in for the body.',
}
