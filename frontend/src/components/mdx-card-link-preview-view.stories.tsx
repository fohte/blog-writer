import type { Meta, StoryObj } from '@storybook/react-vite'

import { MdxCardLinkPreviewView } from '#components/mdx-card-link-preview-view'

const meta = {
  title: 'Editor/MdxCardLinkPreviewView',
  component: MdxCardLinkPreviewView,
} satisfies Meta<typeof MdxCardLinkPreviewView>

export default meta
type Story = StoryObj<typeof meta>

export const FailedRequest: Story = {
  name: 'the card offers a way to specify content after retrieval fails.',
  args: {
    acquisition: 'error',
    href: 'https://docs.example.test/unknown',
    onSpecify: () => undefined,
  },
}

export const ManualOverride: Story = {
  name: 'the card keeps manual content without an error notice.',
  args: {
    acquisition: 'unavailable',
    href: 'https://docs.example.test/unknown',
    manual: { title: 'A manually supplied title' },
  },
}
