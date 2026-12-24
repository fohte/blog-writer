import type { Meta, StoryObj } from '@storybook/react-vite'

import { ProposalCard } from '#components/proposal-card'

const meta = {
  title: 'Editor/ProposalCard',
  component: ProposalCard,
  decorators: [
    (Story) => (
      <div className="w-full max-w-85">
        <Story />
      </div>
    ),
  ],
  args: {
    ariaLabel: '想定読者の提案 · 12-08 21:40',
    label: '提案 · 12-08 21:40',
    original: '個人開発で PWA を作っている人',
    replacement: '個人開発で、オフラインでも使える PWA を作っている人',
    note: '本文が圏外での利用を前提に書かれているため',
    onAccept: () => {},
    onReject: () => {},
  },
} satisfies Meta<typeof ProposalCard>

export default meta
type Story = StoryObj<typeof meta>

export const Pending: Story = {
  name: 'the card shows the difference, the reason, and both decisions',
}

export const Stale: Story = {
  name: 'the card warns that the field changed after the proposal and offers to replace the current value',
  args: {
    original: '週末に PWA を作っている人',
    staleOriginal: '個人開発で PWA を作っている人',
  },
}

export const NewValue: Story = {
  name: 'the card proposes a value for an empty field without a reason',
  args: {
    label: '提案 (新規) · 12-08 21:40',
    original: '',
    note: '',
  },
}
