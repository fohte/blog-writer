import type { Meta, StoryObj } from '@storybook/react-vite'

import { OutlineRowBadges } from '#components/outline-row-badges'

const meta = {
  component: OutlineRowBadges,
  args: { moveConflictCount: 0 },
} satisfies Meta<typeof OutlineRowBadges>

export default meta
type Story = StoryObj<typeof meta>

export const Clear: Story = {
  name: 'a heading has no leftover text after moving.',
}

export const MoveConflict: Story = {
  name: 'a heading shows how much text remained after a move.',
  args: { moveConflictCount: 1 },
}
