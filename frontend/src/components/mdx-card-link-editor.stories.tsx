import type { Meta, StoryObj } from '@storybook/react-vite'

import { MdxCardLinkEditor } from '#components/mdx-card-link-editor'

const meta = {
  title: 'Editor/MdxCardLinkEditor',
  component: MdxCardLinkEditor,
  args: {
    acquisition: 'success',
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
    onHistory: () => undefined,
    onReset: () => undefined,
  },
} satisfies Meta<typeof MdxCardLinkEditor>

export default meta
type Story = StoryObj<typeof meta>

export const OpenWithManualTitle: Story = {
  name: 'the editor shows its manual title and automatic fallback details.',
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
