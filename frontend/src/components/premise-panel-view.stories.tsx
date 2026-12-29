import type { Meta, StoryObj } from '@storybook/react-vite'

import { PremisePanelView } from '#components/premise-panel-view'

const meta = {
  title: 'Editor/PremisePanelView',
  component: PremisePanelView,
  args: {
    values: {
      audience: '新しい道具を学んでいる人',
      purpose: '使い方を分かりやすく説明する',
      claim: '小さな手順に分けると、初めてでも試しやすい',
    },
    onValueChange: () => {},
  },
} satisfies Meta<typeof PremisePanelView>

export default meta
type Story = StoryObj<typeof meta>

export const Filled: Story = {
  name: 'the premise panel shows the saved reader, purpose, and claim.',
}

export const Empty: Story = {
  name: 'the premise panel shows empty reader, purpose, and claim fields.',
  args: {
    values: { audience: '', purpose: '', claim: '' },
  },
}
