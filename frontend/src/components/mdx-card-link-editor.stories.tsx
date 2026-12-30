import type { Meta, StoryObj } from '@storybook/react-vite'

import { MdxCardLinkEditor } from '#components/mdx-card-link-editor'

const meta = {
  title: 'Editor/MdxCardLinkEditor',
  component: MdxCardLinkEditor,
  args: {
    acquisition: 'success',
    focusPending: false,
    href: 'https://docs.example.test/guide',
    manual: { title: 'A manually supplied title' },
    ogp: {
      available: true,
      description: 'A short guide to a useful topic.',
      final_url: 'https://docs.example.test/guide',
      image:
        'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="160" height="100"%3E%3Crect width="160" height="100" fill="%23dbeafe"/%3E%3C/svg%3E',
      title: 'A useful guide',
    },
    onChange: () => undefined,
    onClose: () => undefined,
    onFocusConsumed: () => undefined,
    onHistory: () => undefined,
  },
} satisfies Meta<typeof MdxCardLinkEditor>

export default meta
type Story = StoryObj<typeof meta>

export const OpenWithManualTitle: Story = {
  name: 'the editor shows its manual title and automatic fallback details.',
}

export const FocusedManualTitle: Story = {
  name: 'the focused title field shows its manual value and automatic fallback.',
  args: { focusPending: true },
}

export const ManualDetailsWithAutomaticFallback: Story = {
  name: 'manual fields show automatic details and an invalid image error.',
  args: {
    manual: {
      description: 'A manually supplied description.',
      image: '/manual-image.png',
      title: 'A manually supplied title',
    },
  },
}

export const ManualDetailsWithoutAutomaticValues: Story = {
  name: 'manual fields omit automatic rows when values are unavailable.',
  args: {
    manual: {
      description: 'A manually supplied description.',
      image: '/manual-image.png',
      title: 'A manually supplied title',
    },
    ogp: {
      available: true,
      description: null,
      final_url: 'https://docs.example.test/guide',
      image: null,
      title: null,
    },
  },
}

export const InvalidImageUrl: Story = {
  name: 'the image field explains how to fix an invalid URL.',
  args: { manual: { image: '/images/guide.webp' } },
}

export const LoadingMetadata: Story = {
  name: 'the editor stays ready while automatic metadata loads.',
  args: {
    acquisition: 'loading',
    manual: undefined,
    ogp: undefined,
  },
}
