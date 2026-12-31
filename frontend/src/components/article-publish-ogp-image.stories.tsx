import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticlePublishOgpImage } from '#components/article-publish-ogp-image'
import sampleOgpImageUrl from '#components/article-publish-ogp-image-fixture.svg?url'
import type { ArticlePreviewOgpState } from '#hooks/use-article-preview-ogp'

const preview = {
  status: 'ready',
  url: 'https://preview.example.test/sample-entry',
} as const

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
      imageUrl: sampleOgpImageUrl,
    } satisfies ArticlePreviewOgpState,
  },
}
