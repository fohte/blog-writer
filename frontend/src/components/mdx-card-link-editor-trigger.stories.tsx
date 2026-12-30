import type { Meta, StoryObj } from '@storybook/react-vite'

import { MdxCardLinkEditorTrigger } from '#components/mdx-card-link-editor-trigger'

const meta = {
  title: 'Editor/MdxCardLinkEditorTrigger',
  component: MdxCardLinkEditorTrigger,
} satisfies Meta<typeof MdxCardLinkEditorTrigger>

export default meta
type Story = StoryObj<typeof meta>

export const SourceFocused: Story = {
  name: 'the focused source offers manual card details.',
  args: { onOpen: () => undefined },
  render: (args) => (
    <div className="flex flex-col">
      <p className="font-mono text-sm card-link-editor-muted-text">
        {'<CardLink href="https://docs.example.test/guide" />'}
      </p>
      <MdxCardLinkEditorTrigger {...args} />
    </div>
  ),
}
