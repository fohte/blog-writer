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
    highlighted: false,
    value: 640,
  },
} satisfies Meta<typeof ColumnResizeHandle>

export default meta
type Story = StoryObj<typeof meta>

export const Highlighted: Story = {
  name: 'the separator line appears during interaction',
  args: { highlighted: true },
  render: renderHandle,
}

export const Idle: Story = {
  name: 'the separator stays subtle before interaction',
  render: renderHandle,
}
