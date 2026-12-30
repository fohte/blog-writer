import type { Meta, StoryObj } from '@storybook/react-vite'

import { MdxCardLinkAutomaticValueRow } from '#components/mdx-card-link-automatic-value-row'

const meta = {
  title: 'Editor/MdxCardLinkAutomaticValueRow',
  component: MdxCardLinkAutomaticValueRow,
} satisfies Meta<typeof MdxCardLinkAutomaticValueRow>

export default meta
type Story = StoryObj<typeof meta>

export const ManualValueWithAutomaticFallback: Story = {
  name: 'the overridden field shows its automatic value and reset action.',
  args: {
    automatic: 'A sample page title',
    onReset: () => undefined,
    value: 'A manually supplied title',
  },
}
