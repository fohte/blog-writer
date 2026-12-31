import type { Meta, StoryObj } from '@storybook/react-vite'

import { MobileEditorHeader } from '#components/mobile-editor-header'
import { SyncStatus } from '#components/sync-status'

const meta = {
  title: 'Editor/MobileEditorHeader',
  component: MobileEditorHeader,
  decorators: [
    (Story) => (
      <div className="w-full max-w-97.5">
        <Story />
      </div>
    ),
  ],
  args: {
    title: 'A practical guide to writing focused articles on a phone',
    status: <SyncStatus state="synced" />,
    actions: (
      <div className="flex items-center gap-1">
        <button className="h-11 px-2 text-sm font-bold" type="button">
          公開
        </button>
        <button className="size-11 text-base" type="button">
          ⋯
        </button>
      </div>
    ),
    onBack: () => {},
  },
} satisfies Meta<typeof MobileEditorHeader>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: 'the header truncates a long title beside the sync status and publishing actions.',
}

export const Narrow: Story = {
  name: 'the header keeps its back and publishing actions at 320px wide.',
  decorators: [
    (Story) => (
      <div className="w-80">
        <Story />
      </div>
    ),
  ],
}
