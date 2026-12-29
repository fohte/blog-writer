import type { Meta, StoryObj } from '@storybook/react-vite'

import { MemoRowMenu } from '#components/memo-row-menu'

const meta = {
  component: MemoRowMenu,
  args: {
    text: '記事の導入を簡潔にする',
    canMoveUp: true,
    canMoveDown: true,
    onMove: () => {},
    onDelete: () => {},
  },
} satisfies Meta<typeof MemoRowMenu>

export default meta
type Story = StoryObj<typeof meta>

export const Closed: Story = {
  name: 'the memo row shows a button for its actions.',
}

export const Open: Story = {
  name: 'the open memo menu offers moving the row and deleting it.',
  args: { defaultOpen: true },
}

export const FirstMemo: Story = {
  name: 'the first memo cannot move any higher.',
  args: { canMoveUp: false, defaultOpen: true },
}
