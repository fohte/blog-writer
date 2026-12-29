import type { Meta, StoryObj } from '@storybook/react-vite'

import { MemoPanelView } from '#components/memo-panel-view'

const mixedMemos = [
  {
    id: 'memo-a',
    text: '記事の導入を簡潔にする',
    order: 0,
    state: { kind: 'unorganized' as const },
  },
  {
    id: 'memo-b',
    text: '背景にある課題を説明する',
    order: 1,
    state: { kind: 'unorganized' as const },
  },
  {
    id: 'memo-c',
    text: '補足資料を追加する',
    order: 2,
    state: { kind: 'dismissed' as const },
  },
  {
    id: 'memo-d',
    text: '読者がつまずきやすい手順を先に示す',
    order: 3,
    state: { kind: 'unorganized' as const },
  },
]

const meta = {
  component: MemoPanelView,
  args: {
    draft: '',
    deletedExpanded: false,
    onDraftChange: () => {},
    onAddMemo: () => {},
    onMoveMemo: () => {},
    onDeleteMemo: () => {},
    onRestoreMemo: () => {},
    onDeletedExpandedChange: () => {},
  },
} satisfies Meta<typeof MemoPanelView>

export default meta
type Story = StoryObj<typeof meta>

export const Empty: Story = {
  name: 'the memo panel has no active notes.',
  args: { memos: [] },
}

export const DraftReady: Story = {
  name: 'a draft is ready to add as a memo.',
  args: {
    draft: '記事の導入を簡潔にする',
    memos: [],
  },
}

export const MemoList: Story = {
  name: 'the memo list shows full text and a menu for each active memo.',
  args: { memos: mixedMemos },
}

export const DeletedMemosOpen: Story = {
  name: 'the expanded deleted memo list offers a restore action.',
  args: { deletedExpanded: true, memos: mixedMemos },
}

export const FullMemoText: Story = {
  name: 'a memo with multiple lines stays fully visible.',
  args: {
    memos: [
      {
        id: 'memo-long',
        text: [
          '最初の段落には記事の背景を書く。',
          '次の行には確認したい資料と補足の考えを書く。',
        ].join('\n'),
        order: 0,
        state: { kind: 'unorganized' as const },
      },
    ],
  },
}

export const OperationError: Story = {
  name: 'a memo action could not be saved.',
  args: {
    error: 'メモを更新できませんでした。',
    memos: [],
  },
}
