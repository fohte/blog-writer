import type { Meta, StoryObj } from '@storybook/react-vite'
import { useEffect, useMemo } from 'react'
import * as Y from 'yjs'

import type { Memo } from '#article/index'
import { MemoPanelView } from '#components/memo-panel-view'

type MemoStoryData =
  | {
      id: string
      title: string
      body: string
      order: number
      state: Memo['state']
    }
  | {
      id: string
      legacyText: string
      order: number
      state: Memo['state']
    }

type StoryArgs = {
  memos: MemoStoryData[]
  draft: string
  isMobile: boolean
  error?: string | undefined
  deletedExpanded: boolean
  onDraftChange: (value: string) => void
  onAddMemo: () => void
  onOpenMemo: (id: string) => void
  onMoveMemo: (id: string, direction: 'up' | 'down') => void
  onDeleteMemo: (id: string) => void
  onRestoreMemo: (id: string) => void
  onDeletedExpandedChange: (expanded: boolean) => void
}

function createMemoFixture(data: MemoStoryData, doc: Y.Doc): Memo {
  if ('legacyText' in data)
    return {
      id: data.id,
      title: '',
      contentText: data.legacyText,
      legacyText: data.legacyText,
      order: data.order,
      state: data.state,
    }

  const content = doc.getText(`memo-${data.id}`)
  if (data.body.length > 0) {
    content.insert(0, data.body)
  }
  return {
    id: data.id,
    title: data.title,
    contentText: data.body,
    content,
    order: data.order,
    state: data.state,
  }
}

function MemoPanelStory(args: StoryArgs) {
  const { doc, memos } = useMemo(() => {
    const doc = new Y.Doc()
    return {
      doc,
      memos: args.memos.map((memo) => createMemoFixture(memo, doc)),
    }
  }, [args.memos])

  useEffect(
    () => () => {
      doc.destroy()
    },
    [doc],
  )

  return <MemoPanelView {...args} memos={memos} />
}

const mixedMemos: MemoStoryData[] = [
  {
    id: 'memo-a',
    title: '同期の準備',
    body: '必要な端末を確認する。',
    order: 0,
    state: { kind: 'unorganized' },
  },
  {
    id: 'memo-b',
    title: '確認用 URL',
    body: 'https://example.test/a-very-long-path-without-spaces-for-the-row-preview',
    order: 1,
    state: { kind: 'unorganized' },
  },
  {
    id: 'memo-c',
    title: '補足の記録',
    body: '',
    order: 2,
    state: { kind: 'dismissed' },
  },
  {
    id: 'memo-d',
    title: '',
    body: '思いついた点を短く記録する。',
    order: 3,
    state: { kind: 'unorganized' },
  },
]

const deletedOnlyMemo: MemoStoryData = {
  id: 'memo-deleted',
  title: '後で確認する',
  body: '確認内容をメモに残す。',
  order: 0,
  state: { kind: 'dismissed' },
}

const legacyMemo: MemoStoryData = {
  id: 'memo-legacy',
  legacyText: '移行前の全文を表示し、同期後に編集できる。',
  order: 0,
  state: { kind: 'unorganized' },
}

const meta = {
  component: MemoPanelStory,
  args: {
    draft: '',
    deletedExpanded: false,
    isMobile: false,
    onDraftChange: () => {},
    onAddMemo: () => {},
    onOpenMemo: () => {},
    onMoveMemo: () => {},
    onDeleteMemo: () => {},
    onRestoreMemo: () => {},
    onDeletedExpandedChange: () => {},
  },
} satisfies Meta<StoryArgs>

export default meta
type Story = StoryObj<typeof meta>

export const Empty: Story = {
  name: 'the memo panel has no active notes.',
  args: { memos: [] },
  tags: ['desktop-only'],
}

export const DraftReady: Story = {
  name: 'a short draft is ready to add as a memo.',
  args: {
    draft: 'A short note',
    memos: [],
  },
  tags: ['desktop-only'],
}

export const MemoList: Story = {
  name: 'the memo list keeps each title and body excerpt on one row.',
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

export const LegacyMemo: Story = {
  name: 'an unconverted memo shows a one-line preview without a menu.',
  args: { memos: [legacyMemo] },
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
  name: 'the phone memo list uses larger rows and a short placeholder.',
  args: { isMobile: true, memos: mixedMemos },
  tags: ['mobile-only'],
}

export const PhoneDeletedMemosOpen: Story = {
  name: 'the phone memo list shows deleted notes and restore actions.',
  args: { isMobile: true, deletedExpanded: true, memos: mixedMemos },
  tags: ['mobile-only'],
}

export const PhoneDeletedMemosOnly: Story = {
  name: 'the phone memo list shows its empty state above deleted notes.',
  args: { isMobile: true, memos: [deletedOnlyMemo] },
  tags: ['mobile-only'],
}

export const PhoneEmpty: Story = {
  name: 'the phone memo panel leaves space below its empty state.',
  args: { isMobile: true, memos: [] },
  tags: ['mobile-only'],
}

export const PhoneLegacyMemo: Story = {
  name: 'an unconverted phone memo has no menu and keeps its preview.',
  args: { isMobile: true, memos: [legacyMemo] },
  tags: ['mobile-only'],
}
