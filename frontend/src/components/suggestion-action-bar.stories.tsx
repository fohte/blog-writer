import type { Meta, StoryObj } from '@storybook/react-vite'

import { SuggestionActionBar } from '#components/suggestion-action-bar'

const meta = {
  component: SuggestionActionBar,
  args: {
    onAccept: () => undefined,
    onReject: () => undefined,
  },
} satisfies Meta<typeof SuggestionActionBar>

export default meta
type Story = StoryObj<typeof meta>

export const Proposal: Story = {
  name: 'the band shows what the proposal replaces and the reject and accept keys.',
  args: {
    target: '段落を置き換え',
  },
}

export const WithNote: Story = {
  name: 'the band shows the note that comes with a suggestion that has no other details.',
  args: {
    target: '選択範囲を置き換え',
    note: '根拠の資料: Sample source',
  },
}

export const WithMarkup: Story = {
  name: 'the band says that HTML and links in the suggestion stay as text until it is accepted.',
  args: {
    target: '挿入',
    showsMarkupAsText: true,
  },
}

export const Narrow: Story = {
  name: 'the band wraps its actions onto a second row in a narrow column.',
  render: (args) => (
    <div style={{ width: '20rem' }}>
      <SuggestionActionBar {...args} />
    </div>
  ),
  args: {
    target: '段落を置き換え',
  },
}

const navigation = {
  current: 1,
  total: 2,
  onNext: () => undefined,
  onPrevious: () => undefined,
}

export const WithNavigation: Story = {
  name: 'the band shows which of the suggestions this is and the key that moves to the next one.',
  args: {
    target: '段落を置き換え',
    navigation,
  },
}

const phoneScreen: NonNullable<Story['decorators']> = [
  (Story) => (
    <div className="relative h-96 w-full max-w-97.5 transform-gpu">
      <Story />
    </div>
  ),
]

export const Sheet: Story = {
  name: 'on a phone, the bottom sheet shows what the proposal replaces above large reject and accept buttons.',
  args: {
    presentation: 'sheet',
    target: '段落を置き換え',
  },
  decorators: phoneScreen,
}

export const SheetWithNavigation: Story = {
  name: 'on a phone, the bottom sheet puts previous and next buttons around which of the suggestions this is.',
  args: {
    presentation: 'sheet',
    target: '段落を置き換え',
    navigation,
  },
  decorators: phoneScreen,
}
