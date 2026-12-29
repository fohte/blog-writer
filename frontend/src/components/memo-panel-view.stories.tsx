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

const deletedOnlyMemo = {
  id: 'memo-deleted',
  text: '削除したメモ',
  order: 0,
  state: { kind: 'dismissed' as const },
}

const meta = {
  component: MemoPanelView,
  args: {
    draft: '',
    deletedExpanded: false,
    isMobile: false,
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
  tags: ['desktop-only'],
}

export const DraftReady: Story = {
  name: 'a draft is ready to add as a memo.',
  args: {
    draft: '記事の導入を簡潔にする',
    memos: [],
  },
  tags: ['desktop-only'],
}

export const MemoList: Story = {
  name: 'the memo list shows full text and a menu for each active memo.',
  args: { memos: mixedMemos },
  tags: ['desktop-only'],
}

export const DeletedMemosOpen: Story = {
  name: 'the expanded deleted memo list offers a restore action.',
  args: { deletedExpanded: true, memos: mixedMemos },
  tags: ['desktop-only'],
}

export const DeletedMemosOnly: Story = {
  name: 'the panel shows its empty active list above deleted memos.',
  args: { memos: [deletedOnlyMemo] },
  tags: ['desktop-only'],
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
  tags: ['desktop-only'],
}

export const OperationError: Story = {
  name: 'a memo action could not be saved.',
  args: {
    error: 'メモを更新できませんでした。',
    memos: [],
  },
  tags: ['desktop-only'],
}

export const PhoneMemoList: Story = {
  name: 'the phone memo list uses a short placeholder and larger rows.',
  args: { isMobile: true, memos: mixedMemos },
  tags: ['mobile-only'],
}

export const PhoneDeletedMemosOpen: Story = {
  name: 'the phone memo list shows deleted notes and restore actions.',
  args: { isMobile: true, deletedExpanded: true, memos: mixedMemos },
  tags: ['mobile-only'],
}

export const PhoneDeletedMemosOnly: Story = {
  name: 'the phone panel shows its empty active list above deleted memos.',
  args: { isMobile: true, memos: [deletedOnlyMemo] },
  tags: ['mobile-only'],
}

export const PhoneEmpty: Story = {
  name: 'the phone memo panel shows its empty state.',
  args: { isMobile: true, memos: [] },
  tags: ['mobile-only'],
}

export const PhoneFullMemoText: Story = {
  name: 'the phone memo list keeps multiline text visible.',
  args: {
    isMobile: true,
    memos: [
      {
        id: 'memo-long',
        text: [
          '最初の段落には記事の背景を書く。',
          '次の行には確認したい資料と補足の考えを書く。',
        ].join('\n'),
        order: 0,
        state: { kind: 'unorganized' },
      },
    ],
  },
  tags: ['mobile-only'],
}
