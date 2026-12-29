import type { Meta, StoryObj } from '@storybook/react-vite'
import type { ComponentProps } from 'react'

import { ColumnResizeHandle } from '#components/column-resize-handle'

const noop = () => undefined
const renderHandle = (args: ComponentProps<typeof ColumnResizeHandle>) => (
  <div className="relative ml-8 h-96 w-80 border border-border bg-muted/20">
    <ColumnResizeHandle {...args} />
    <aside className="absolute inset-y-0 left-0 w-full border-l border-border bg-background p-4 text-sm">
      Memo and reference material
    </aside>
  </div>
)

const meta = {
  title: 'Editor/ColumnResizeHandle',
  component: ColumnResizeHandle,
  args: {
    max: 696,
    min: 340,
    onBlur: noop,
    onDoubleClick: noop,
    onFocus: noop,
    onKeyDown: noop,
    onPointerCancel: noop,
    onPointerDown: noop,
    onPointerEnter: noop,
    onPointerLeave: noop,
    onPointerMove: noop,
    onPointerUp: noop,
    state: 'idle',
    value: 640,
  },
} satisfies Meta<typeof ColumnResizeHandle>

export default meta
type Story = StoryObj<typeof meta>

export const Dragging: Story = {
  name: 'the separator stays highlighted while the column is being resized',
  args: { state: 'dragging' },
  render: renderHandle,
}

export const Hovered: Story = {
  name: 'the separator line appears when the pointer is over it',
  args: { state: 'hovered' },
  render: renderHandle,
}

export const Focused: Story = {
  name: 'the separator line appears while it has keyboard focus',
  args: { state: 'focused' },
  render: renderHandle,
}

export const Idle: Story = {
  name: 'the separator stays subtle before interaction',
  render: renderHandle,
}
