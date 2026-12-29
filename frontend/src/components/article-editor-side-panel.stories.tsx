import { Tabs } from '@fohte/ui/tabs'
import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticleEditorSidePanel } from '#components/article-editor-side-panel'
import { SourceDetailView } from '#components/source-detail-view'

const panels = [
  { value: 'memo', label: 'メモ', count: 2 },
  { value: 'premise', label: '前提' },
  { value: 'sources', label: '資料', count: 1 },
] as const

const source = {
  id: 'source-detail',
  kind: 'url',
  title: '調査資料',
  url: 'https://research.example.invalid/brief',
  fileName: null,
  checkedAt: '2026-12-10T00:00:00.000Z',
  publishedAt: null,
  status: 'ready',
  summary: '',
  addedAt: null,
} as const

const body = `# 調査資料

保存した本文を資料タブ内で読み返せます。

## 確認した内容

- 要点を一覧で確認できます。
- 本文は詳細欄の中でスクロールします。`

const meta = {
  component: ArticleEditorSidePanel,
  args: {
    isMobile: false,
    writingOutline: false,
    sourceDetailVisible: false,
    panels,
    memoContent: '執筆中に残したメモです。',
    premiseContent: '記事で確認する前提です。',
    sourcesContent: '保存済みの資料を一覧に表示します。',
  },
  decorators: [
    (Story) => (
      <Tabs defaultValue="sources">
        <div className="flex h-dvh w-full">
          <Story />
        </div>
      </Tabs>
    ),
  ],
} satisfies Meta<typeof ArticleEditorSidePanel>

export default meta
type Story = StoryObj<typeof meta>

export const Sources: Story = {
  name: '資料タブを選んだときに一覧を表示する',
  tags: ['desktop-only'],
}

export const SourceDetail: Story = {
  name: '資料詳細を開いたときに本文の領域を保つ',
  args: {
    sourceDetailVisible: true,
    sourcesContent: (
      <SourceDetailView
        bodyState={{ kind: 'loaded', body }}
        editedEvidenceCount={0}
        findings={[]}
        isMobile={false}
        onBack={() => {}}
        onClose={() => {}}
        onRetry={() => {}}
        source={source}
      />
    ),
  },
  tags: ['desktop-only'],
}

export const Mobile: Story = {
  name: 'iPhone では記事タブの選択に応じてパネルを表示する',
  args: { isMobile: true },
  tags: ['mobile-only'],
}
