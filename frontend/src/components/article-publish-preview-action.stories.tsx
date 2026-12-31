import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticlePublishPreviewAction } from '#components/article-publish-preview-action'

const meta = {
  component: ArticlePublishPreviewAction,
} satisfies Meta<typeof ArticlePublishPreviewAction>

export default meta
type Story = StoryObj<typeof meta>

export const Building: Story = {
  name: 'the preview is still building',
  args: {
    preview: { status: 'building' },
  },
}

export const Ready: Story = {
  name: 'the preview is ready to open',
  args: {
    preview: {
      status: 'ready',
      url: 'https://preview.example.test/sample-entry',
    },
  },
}

export const FailedWithLog: Story = {
  name: 'the preview failed with a CI log available',
  args: {
    preview: {
      status: 'failed',
      log_url: 'https://github.example/actions/runs/123',
    },
  },
}

export const FailedWithoutLog: Story = {
  name: 'the preview failed without a CI log',
  args: {
    preview: { status: 'failed', log_url: null },
  },
}
