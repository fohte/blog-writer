import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticleOpening } from '#components/article-opening'

const meta = {
  title: 'Editor/ArticleOpening',
  component: ArticleOpening,
  args: {
    title: 'A useful article',
    state: 'loading',
    onRetry: () => {},
  },
} satisfies Meta<typeof ArticleOpening>

export default meta
type Story = StoryObj<typeof meta>

export const Loading: Story = {
  name: 'the title is plain text above gray lines until the body arrives.',
  tags: ['desktop-only'],
}

export const LoadingWithoutTitle: Story = {
  name: 'a gray line stands in for a title that has not arrived.',
  args: { title: '' },
  tags: ['desktop-only'],
}

export const Failed: Story = {
  name: 'an alert offers to load the article again.',
  args: { state: 'failed' },
  tags: ['desktop-only'],
}

export const Offline: Story = {
  name: 'a notice says the article loads once back online.',
  args: { state: 'offline' },
  tags: ['desktop-only'],
}

export const PhoneLoading: Story = {
  name: 'on a phone, the title is plain text above gray lines until the body arrives.',
  args: { mobile: true },
  tags: ['mobile-only'],
}

export const PhoneLoadingWithoutTitle: Story = {
  name: 'on a phone, a gray line stands in for a title that has not arrived.',
  args: { mobile: true, title: '' },
  tags: ['mobile-only'],
}

export const PhoneFailed: Story = {
  name: 'on a phone, an alert offers to load the article again.',
  args: { mobile: true, state: 'failed' },
  tags: ['mobile-only'],
}

export const PhoneOffline: Story = {
  name: 'on a phone, a notice says the article loads once back online.',
  args: { mobile: true, state: 'offline' },
  tags: ['mobile-only'],
}
