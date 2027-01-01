import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticlePublicationFailureBanner } from '#components/article-publication-failure-banner'

const meta = {
  title: 'Editor/ArticlePublicationFailureBanner',
  component: ArticlePublicationFailureBanner,
  args: {
    failure: {
      kind: 'check_failure',
      details: '',
      paths: [],
      checks: [],
    },
    mobile: false,
    onOpenPublish: () => {},
  },
  decorators: [
    (Story) => (
      <div className="mx-auto w-full max-w-175">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ArticlePublicationFailureBanner>

export default meta
type Story = StoryObj<typeof meta>

export const CheckFailure: Story = {
  name: 'the desktop editor explains that a CI check failed.',
  tags: ['desktop-only'],
}

export const LongFailureReason: Story = {
  name: 'the desktop editor keeps the longest failure reason beside its action.',
  args: {
    failure: {
      kind: 'article_changed',
      details: '',
      paths: [],
      checks: [],
    },
  },
  tags: ['desktop-only'],
}

export const PhoneCheckFailure: Story = {
  name: 'the phone editor places the CI failure below the header.',
  args: { mobile: true },
  tags: ['mobile-only'],
  decorators: [
    (Story) => (
      <div className="w-full max-w-97.5 border border-border">
        <Story />
      </div>
    ),
  ],
}

export const PhoneLongFailureReason: Story = {
  name: 'the phone editor wraps the longest failure reason above its action.',
  args: {
    failure: {
      kind: 'article_changed',
      details: '',
      paths: [],
      checks: [],
    },
    mobile: true,
  },
  tags: ['mobile-only'],
  decorators: [
    (Story) => (
      <div className="w-full max-w-97.5 border border-border">
        <Story />
      </div>
    ),
  ],
}
