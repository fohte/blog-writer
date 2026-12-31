import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticlePublishOgpImage } from '#components/article-publish-ogp-image'
import type { ArticlePreviewOgpState } from '#hooks/use-article-preview-ogp'

const preview = {
  status: 'ready',
  url: 'https://preview.example.test/sample-entry',
} as const

const sampleImage =
  'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%221200%22 height=%22630%22 viewBox=%220 0 1200 630%22%3E%3Crect width=%221200%22 height=%22630%22 fill=%22%23141414%22/%3E%3Ctext x=%2260%22 y=%22320%22 fill=%22%23fafafa%22 font-size=%2252%22%3EExample OG image%3C/text%3E%3C/svg%3E'

const meta = {
  component: ArticlePublishOgpImage,
  args: {
    preview,
    state: { status: 'loading' },
    onRetry: () => {},
    onImageLoad: () => {},
    onImageError: () => {},
  },
} satisfies Meta<typeof ArticlePublishOgpImage>

export default meta
type Story = StoryObj<typeof meta>

export const Building: Story = {
  name: 'the preview is still building',
  args: {
    preview: { status: 'building' },
    state: undefined,
  },
}

export const Loading: Story = {
  name: 'the preview OG image is loading',
}

export const Failed: Story = {
  name: 'the preview OG image could not be loaded',
  args: { state: { status: 'failed' } },
}

export const Missing: Story = {
  name: 'the article has no OG image',
  args: { state: { status: 'missing' } },
}

export const Ready: Story = {
  name: 'the preview OG image is ready to open',
  args: {
    state: {
      status: 'ready',
      imageUrl: sampleImage,
    } satisfies ArticlePreviewOgpState,
  },
}
