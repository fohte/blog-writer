import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticleEditorHeader } from '#components/article-editor-header'

const meta = {
  title: 'Editor/ArticleEditorHeader',
  component: ArticleEditorHeader,
  args: {
    mobile: false,
    title: 'A useful article',
    syncStatus: 'synced',
    onBack: () => {},
    actions: (
      <div className="flex items-center gap-3">
        <span className="text-xs text-muted-foreground-strong">
          ファイル ✓ notes/example.md
        </span>
        <button className="size-9 border border-border" type="button">
          ⋯
        </button>
        <button className="border border-border px-3 py-1.5" type="button">
          公開
        </button>
      </div>
    ),
  },
} satisfies Meta<typeof ArticleEditorHeader>

export default meta
type Story = StoryObj<typeof meta>

export const Desktop: Story = {
  name: 'the desktop header shows the article path, sync status, and publishing actions.',
  tags: ['desktop-only'],
}

export const MobileArticle: Story = {
  name: 'the mobile header shows the title, sync status, and publishing actions beside a back button.',
  args: {
    mobile: true,
    actions: (
      <div className="flex items-center gap-1">
        <button className="h-11 px-2 text-sm font-bold" type="button">
          公開
        </button>
        <button className="size-11 text-base" type="button">
          ⋯
        </button>
      </div>
    ),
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
  args: { actions: null, mobile: true },
  tags: ['mobile-only'],
  decorators: [
    (Story) => (
      <div className="w-full max-w-97.5">
        <Story />
      </div>
    ),
  ],
}
