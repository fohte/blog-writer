import type { Meta, StoryObj } from '@storybook/react-vite'
import * as Y from 'yjs'

import { setBody } from '#article/body'
import { ArticleEditorActionsMenu } from '#components/article-editor-actions-menu'

const doc = new Y.Doc()
setBody(doc, '# A short article\n\nA sample paragraph.\n')

const meta = {
  title: 'Editor/ArticleEditorActionsMenu',
  component: ArticleEditorActionsMenu,
  args: {
    articleId: 'sample-article',
    articleTitle: 'A short article',
    doc,
    mobile: false,
    fileSyncEnabled: true,
    syncFilePath: 'notes/example.md',
    syncFileStatus: 'synced',
    publishAvailable: true,
    onOpenFileSyncDialog: () => {},
    onOpenPublish: () => {},
  },
} satisfies Meta<typeof ArticleEditorActionsMenu>

export default meta
type Story = StoryObj<typeof meta>

export const Desktop: Story = {
  name: 'the desktop header shows the synchronized file beside its actions.',
  tags: ['desktop-only'],
}

export const PublicationRunning: Story = {
  name: 'the desktop header shows that publication is running.',
  args: { publicationStatus: 'running' },
  tags: ['desktop-only'],
}

export const PublicationFailed: Story = {
  name: 'the desktop header shows that publication failed.',
  args: { publicationStatus: 'failed' },
  tags: ['desktop-only'],
}

export const MenuOpen: Story = {
  name: 'the open menu offers both file formats and file synchronization.',
  args: { defaultOpen: true },
  tags: ['desktop-only'],
}

export const ExternalChanges: Story = {
  name: 'the menu identifies a file that changed outside the app.',
  args: {
    defaultOpen: true,
    syncFileStatus: 'external_changed',
  },
  tags: ['desktop-only'],
}

export const Unset: Story = {
  name: 'the menu shows an unset file without a desktop file status.',
  args: {
    defaultOpen: true,
    syncFilePath: undefined,
    syncFileStatus: 'unset',
  },
  tags: ['desktop-only'],
}

export const ConfigurationError: Story = {
  name: 'the menu disables file synchronization when its settings cannot load.',
  args: {
    defaultOpen: true,
    fileSyncEnabled: false,
    fileSyncConfigurationError: 'The file sync service is unavailable.',
    syncFilePath: undefined,
    syncFileStatus: 'unset',
  },
  tags: ['desktop-only'],
}

export const ConversionError: Story = {
  name: 'the open menu explains why MDX could not be saved.',
  args: {
    defaultOpen: true,
    initialError: 'MDX 形式に変換できませんでした。',
  },
  tags: ['desktop-only'],
}

export const Mobile: Story = {
  name: 'the mobile header places publishing before the action menu.',
  args: { mobile: true },
  tags: ['mobile-only'],
  decorators: [
    (Story) => (
      <div className="w-full max-w-97.5">
        <Story />
      </div>
    ),
  ],
}

export const MobilePublicationRunning: Story = {
  name: 'the phone header shows the running publication action.',
  args: { mobile: true, publicationStatus: 'running' },
  tags: ['mobile-only'],
  decorators: [
    (Story) => (
      <div className="w-full max-w-97.5">
        <Story />
      </div>
    ),
  ],
}

export const MobilePublicationFailed: Story = {
  name: 'the phone header shows the failed publication action.',
  args: { mobile: true, publicationStatus: 'failed' },
  tags: ['mobile-only'],
  decorators: [
    (Story) => (
      <div className="w-full max-w-97.5">
        <Story />
      </div>
    ),
  ],
}

export const MobileMenuOpen: Story = {
  name: 'the open mobile menu keeps file actions below publishing.',
  args: { defaultOpen: true, mobile: true },
  tags: ['mobile-only'],
  decorators: [
    (Story) => (
      <div className="w-full max-w-97.5">
        <Story />
      </div>
    ),
  ],
}

export const MobileConversionError: Story = {
  name: 'the mobile menu explains why MDX could not be saved.',
  args: {
    defaultOpen: true,
    initialError: 'MDX 形式に変換できませんでした。',
    mobile: true,
  },
  tags: ['mobile-only'],
  decorators: [
    (Story) => (
      <div className="w-full max-w-97.5">
        <Story />
      </div>
    ),
  ],
}

export const MobileExternalChanges: Story = {
  name: 'the mobile menu identifies a file that changed outside the app.',
  args: {
    defaultOpen: true,
    mobile: true,
    syncFileStatus: 'external_changed',
  },
  tags: ['mobile-only'],
  decorators: [
    (Story) => (
      <div className="w-full max-w-97.5">
        <Story />
      </div>
    ),
  ],
}

export const MobileUnset: Story = {
  name: 'the mobile menu shows an unset synchronization file.',
  args: {
    defaultOpen: true,
    mobile: true,
    syncFilePath: undefined,
    syncFileStatus: 'unset',
  },
  tags: ['mobile-only'],
  decorators: [
    (Story) => (
      <div className="w-full max-w-97.5">
        <Story />
      </div>
    ),
  ],
}

export const MobileConfigurationError: Story = {
  name: 'the mobile menu disables synchronization when its settings cannot load.',
  args: {
    defaultOpen: true,
    fileSyncEnabled: false,
    fileSyncConfigurationError: 'The file sync service is unavailable.',
    mobile: true,
    syncFilePath: undefined,
    syncFileStatus: 'unset',
  },
  tags: ['mobile-only'],
  decorators: [
    (Story) => (
      <div className="w-full max-w-97.5">
        <Story />
      </div>
    ),
  ],
}

export const NoPublishDestination: Story = {
  name: 'the action menu remains when no publishing destination is available.',
  args: { publishAvailable: false },
  tags: ['desktop-only'],
}

export const FileSyncDisabled: Story = {
  name: 'the menu hides file synchronization when the server disables it.',
  args: {
    defaultOpen: true,
    fileSyncEnabled: false,
    syncFilePath: 'notes/example.md',
    syncFileStatus: 'synced',
  },
  tags: ['desktop-only'],
}
