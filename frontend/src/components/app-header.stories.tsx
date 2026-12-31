import { Button } from '@fohte/ui/button'
import type { Meta, StoryObj } from '@storybook/react-vite'

import { AppHeader } from '#components/app-header'
import { SyncStatus } from '#components/sync-status'

const meta = {
  component: AppHeader,
} satisfies Meta<typeof AppHeader>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: 'the header shows the logo.',
}

export const WithStatus: Story = {
  name: 'the header shows the connection status next to the logo.',
  args: {
    status: (
      <span className="font-mono text-xs text-muted-foreground-strong">
        ○ オフライン
      </span>
    ),
  },
}

export const InArticle: Story = {
  name: 'the header shows the article title, sync status, and publishing actions.',
  args: {
    articleTitle: 'Notes on a weekend project',
    onHome: () => {},
    status: <SyncStatus state="synced" />,
    actions: (
      <div className="flex items-center gap-3">
        <span className="text-xs text-muted-foreground-strong">
          ファイル ✓ notes/example.md
        </span>
        <Button aria-label="記事の操作" type="button" variant="outline">
          ⋯
        </Button>
        <Button type="button" variant="outline">
          公開
        </Button>
      </div>
    ),
  },
}
