import type { Meta, StoryObj } from '@storybook/react-vite'

import { MobileEditorToolbar } from '#components/mobile-editor-toolbar'

const meta = {
  title: 'Editor/MobileEditorToolbar',
  component: MobileEditorToolbar,
  decorators: [
    (Story) => (
      <div className="flex h-80 w-full max-w-97.5 flex-col justify-end">
        <Story />
      </div>
    ),
  ],
  args: {
    onShowMemo: () => {},
    onShowSources: () => {},
    onShowOutline: () => {},
    moveActions: [],
    moveMenuOpen: false,
    onMove: () => {},
    onMoveMenuOpenChange: () => {},
    onUndo: () => {},
    onRedo: () => {},
  },
} satisfies Meta<typeof MobileEditorToolbar>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: 'the toolbar offers memo, sources, outline, move, undo, and redo.',
}

export const Narrow: Story = {
  name: 'the toolbar keeps every action visible at 320px wide.',
  decorators: [
    (Story) => (
      <div className="flex h-80 w-80 flex-col justify-end">
        <Story />
      </div>
    ),
  ],
}

export const MoveMenuOpen: Story = {
  name: 'the move menu lists the moves for the heading at the cursor.',
  args: {
    moveMenuOpen: true,
    moveActions: [
      { label: 'Move up', input: { from: 20, destination: 0 } },
      { label: 'Move down', input: undefined },
      {
        label: 'Make child',
        input: { from: 20, destination: 20, childOf: 0 },
      },
    ],
  },
}
