import type { Meta, StoryObj } from '@storybook/react-vite'

import { SettingsView } from '#components/settings-view'

const meta = {
  component: SettingsView,
  args: {
    onBack: () => {},
    fileSyncDirectory: '/example/articles',
  },
} satisfies Meta<typeof SettingsView>

export default meta
type Story = StoryObj<typeof meta>

export const Configured: Story = {
  name: 'the settings page shows the synchronization folder',
}

export const RequestError: Story = {
  name: 'the settings page shows a synchronization settings error',
  args: {
    fileSyncDirectory: undefined,
    fileSyncConfigurationError: '同期設定を読み込めませんでした。',
  },
}
