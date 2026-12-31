import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticleFileSyncDialog } from '#components/article-file-sync-dialog'
import { ArticleFileSyncView } from '#components/article-file-sync-view'

const commonViewProps = {
  body: '# A short article\n\nText in the app.\n',
  directory: '/vault/writer',
  onClose: () => {},
  onImport: () => {},
  onOverwrite: () => {},
  onPathChange: () => {},
  onSetPath: () => {},
}

const meta = {
  title: 'Editor/ArticleFileSyncDialog',
  component: ArticleFileSyncDialog,
  args: {
    open: true,
    onOpenChange: () => {},
    children: (
      <ArticleFileSyncView
        {...commonViewProps}
        path="notes/example.md"
        status="synced"
      />
    ),
  },
} satisfies Meta<typeof ArticleFileSyncDialog>

export default meta
type Story = StoryObj<typeof meta>

export const Unset: Story = {
  name: 'the dialog lets an article choose its first synchronization path.',
  args: {
    children: (
      <ArticleFileSyncView {...commonViewProps} path="" status="unset" />
    ),
  },
}

export const Synced: Story = {
  name: 'the dialog shows the configured synchronization path.',
}

export const ExternalChanges: Story = {
  name: 'the dialog compares the app body with the changed file.',
  args: {
    children: (
      <ArticleFileSyncView
        {...commonViewProps}
        content={'# A short article\n\nText from the file.\n'}
        contentHash="sample-hash"
        path="notes/example.md"
        status="external_changed"
      />
    ),
  },
}

export const MissingFile: Story = {
  name: 'the dialog offers to recreate a missing synchronization file.',
  args: {
    children: (
      <ArticleFileSyncView
        {...commonViewProps}
        content={null}
        path="notes/example.md"
        status="external_changed"
      />
    ),
  },
}

export const RequestError: Story = {
  name: 'the dialog keeps its request error visible while remaining closable.',
  args: {
    children: (
      <ArticleFileSyncView
        {...commonViewProps}
        error="The synchronization file could not be read."
        path="notes/example.md"
        status="external_changed"
      />
    ),
  },
}

export const Busy: Story = {
  name: 'the dialog keeps synchronization controls disabled while a request runs.',
  args: {
    children: (
      <ArticleFileSyncView
        {...commonViewProps}
        body={'# A short article\n\nText in the app.\n'}
        busy
        content={'# A short article\n\nText from the file.\n'}
        contentHash="sample-hash"
        path="notes/example.md"
        status="external_changed"
      />
    ),
  },
}
