import type { Meta, StoryObj } from '@storybook/react-vite'
import * as Y from 'yjs'

import { ArticleEditorActionsMenu } from '#components/article-editor-actions-menu'
import { ArticleEditorHeader } from '#components/article-editor-header'

const articleDoc = new Y.Doc()

function renderActions(
  mobile: boolean,
  publishAvailable: boolean,
  syncFilePath = 'notes/example.md',
) {
  return (
    <ArticleEditorActionsMenu
      articleId="sample-article"
      articleTitle="A useful article"
      doc={articleDoc}
      fileSyncEnabled
      mobile={mobile}
      onOpenFileSyncDialog={() => {}}
      onOpenPublish={() => {}}
      publishAvailable={publishAvailable}
      syncFilePath={syncFilePath}
      syncFileStatus="synced"
    />
  )
}

const meta = {
  title: 'Editor/ArticleEditorHeader',
  component: ArticleEditorHeader,
  args: {
    mobile: false,
    title: 'A useful article',
    syncStatus: 'synced',
    onBack: () => {},
    actions: renderActions(false, true),
  },
} satisfies Meta<typeof ArticleEditorHeader>

export default meta
type Story = StoryObj<typeof meta>

export const Desktop: Story = {
  name: 'the desktop header shows the article path, sync status, and publishing actions.',
  tags: ['desktop-only'],
}

export const DesktopNarrowWithLongSyncPath: Story = {
  name: 'the narrow desktop header truncates a long sync path before its actions.',
  args: {
    actions: renderActions(
      false,
      true,
      'notes/technical-writing/long-folder-name/another-folder-name/article.md',
    ),
  },
  tags: ['desktop-only'],
  decorators: [
    (Story) => (
      <div className="w-full max-w-3xl">
        <Story />
      </div>
    ),
  ],
}

export const MobileArticle: Story = {
  name: 'the mobile header shows the title, sync status, and publishing actions beside a back button.',
  args: {
    mobile: true,
    actions: renderActions(true, true),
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

export const MobilePanel: Story = {
  name: 'the mobile header shows the covering panel title and a way back.',
  args: {
    mobile: true,
    mobilePanel: { title: '構成', closeLabel: '本文へ', onClose: () => {} },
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

export const MobileWithoutPublish: Story = {
  name: 'the mobile header hides publishing actions until a destination is available.',
  args: { actions: renderActions(true, false), mobile: true },
  tags: ['mobile-only'],
  decorators: [
    (Story) => (
      <div className="w-full max-w-97.5">
        <Story />
      </div>
    ),
  ],
}
