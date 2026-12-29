import type { Meta, StoryObj } from '@storybook/react-vite'
import { useEffect, useMemo } from 'react'
import * as Y from 'yjs'

import type { Memo } from '#article/index'
import { MemoDetailView } from '#components/memo-detail-view'

type StoryArgs = {
  title: string
  markdown: string
  legacyText?: string | undefined
  isMobile: boolean
  error?: string | undefined
  onBack: () => void
  onClose: () => void
  onDelete: () => void
  onTitleChange: (title: string) => void
}

function MemoDetailStory(args: StoryArgs) {
  const fixture = useMemo(() => {
    if (args.legacyText !== undefined)
      return {
        doc: undefined,
        memo: {
          id: 'memo-example',
          title: '',
          contentText: args.legacyText,
          legacyText: args.legacyText,
          order: 0,
          state: { kind: 'unorganized' as const },
        },
      }

    const doc = new Y.Doc()
    const content = doc.getText('memo-content')
    if (args.markdown.length > 0) content.insert(0, args.markdown)
    const memo: Memo = {
      id: 'memo-example',
      title: args.title,
      contentText: args.markdown,
      content,
      order: 0,
      state: { kind: 'unorganized' },
    }
    return { doc, memo }
  }, [args.legacyText, args.markdown, args.title])

  useEffect(() => () => fixture.doc?.destroy(), [fixture])

  return (
    <div className="h-dvh border border-border" style={{ minHeight: '600px' }}>
      <MemoDetailView
        error={args.error}
        isMobile={args.isMobile}
        memo={fixture.memo}
        onBack={args.onBack}
        onClose={args.onClose}
        onDelete={args.onDelete}
        onTitleChange={args.onTitleChange}
      />
    </div>
  )
}

const meta = {
  component: MemoDetailStory,
  args: {
    title: '保存手順の確認',
    markdown: [
      '同期の準備をする。',
      '',
      '## 接続の確認',
      '必要な項目を記録する。',
    ].join('\n'),
    isMobile: false,
    onBack: () => {},
    onClose: () => {},
    onDelete: () => {},
    onTitleChange: () => {},
  },
} satisfies Meta<StoryArgs>

export default meta
type Story = StoryObj<typeof meta>

export const DesktopEditable: Story = {
  name: 'the desktop detail shows an editable title and Markdown body.',
  tags: ['desktop-only'],
}

export const DesktopEmptyTitleAndBody: Story = {
  name: 'the desktop detail shows empty title and body fields.',
  args: { title: '', markdown: '' },
  tags: ['desktop-only'],
}

export const PhoneEditable: Story = {
  name: 'the phone detail fills the screen and returns to the memo list.',
  args: { isMobile: true },
  tags: ['mobile-only'],
}

export const LegacyReadOnly: Story = {
  name: 'an unconverted memo shows its full text without edit or delete controls.',
  args: {
    title: '',
    markdown: '',
    legacyText: ['移行前のメモ全文を表示する。', '', '変更はできない。'].join(
      '\n',
    ),
  },
  tags: ['desktop-only'],
}

export const PhoneLegacyReadOnly: Story = {
  name: 'an unconverted phone memo shows the full text without edit controls.',
  args: {
    title: '',
    markdown: '',
    legacyText: ['移行前のメモ全文を表示する。', '', '変更はできない。'].join(
      '\n',
    ),
    isMobile: true,
  },
  tags: ['mobile-only'],
}
