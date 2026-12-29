import type { Meta, StoryObj } from '@storybook/react-vite'

import { SourcePanelView } from '#components/source-panel-view'

const meta = {
  component: SourcePanelView,
  args: {
    sources: [],
    findings: [],
    evidence: [],
    pending: [],
    selectedSourceId: null,
    bodyState: { kind: 'loading' },
    isMobile: false,
    pasteTargetId: null,
    pastedBody: '',
    onAddUrl: () => true,
    onAddFile: () => {},
    onDrop: () => {},
    onDragOver: () => {},
    onPaste: () => {},
    onSelectSource: () => {},
    onBackToSources: () => {},
    onClosePanel: () => {},
    onRetryBody: () => {},
    onDeleteSource: () => {},
    onPasteTarget: () => {},
    onPastedBodyChange: () => {},
    onSavePastedBody: () => {},
  },
} satisfies Meta<typeof SourcePanelView>

export default meta
type Story = StoryObj<typeof meta>

const readySource = {
  id: 'source-a',
  kind: 'url',
  title: '公開統計の概要',
  url: 'https://data.example.invalid/report',
  fileName: null,
  checkedAt: '2026-01-14T00:00:00.000Z',
  publishedAt: null,
  status: 'ready',
  summary: '調査結果の概要を説明しています。',
  addedAt: null,
} as const

const firstFinding = {
  id: 'finding-a',
  sourceId: 'source-a',
  text: '利用者数は前年より増加しました。',
  quote: '利用者数は前年より 12% 増加しました。',
} as const

export const Empty: Story = {
  name: '資料がまだ登録されていない',
}

export const Importing: Story = {
  name: '資料の取り込み中に進捗を表示する',
  args: {
    pending: [{ id: 'pending-a', label: 'data.example.invalid' }],
  },
}

export const Unavailable: Story = {
  name: '取得できない資料に本文貼り付けを案内する',
  args: {
    sources: [
      {
        ...readySource,
        status: 'unavailable',
        summary: '',
      },
    ],
    pasteTargetId: readySource.id,
    pastedBody: 'ここに資料本文を貼り付けます。',
  },
}

export const MobileUnavailable: Story = {
  name: 'iPhone で取得できない資料に本文貼り付けを案内する',
  tags: ['mobile-only'],
  args: {
    isMobile: true,
    sources: [
      {
        ...readySource,
        status: 'unavailable',
        summary: '',
      },
    ],
  },
}

export const LoginRequired: Story = {
  name: 'ログインが必要で取得できない資料に要ログインと表示する',
  args: {
    sources: [
      {
        ...readySource,
        status: 'loginRequired',
        summary: '',
      },
    ],
  },
}

export const PreviouslyFailedAnalysis: Story = {
  name: '以前の要約に失敗した資料を一覧に表示する',
  args: {
    sources: [
      {
        ...readySource,
        title: '保存済みの資料',
        status: 'analysisFailed',
        summary: '前回の取得内容に基づく資料の概要です。',
      },
    ],
    findings: [
      {
        ...firstFinding,
        text: '保存時点の利用者数を示しています。',
        quote: '前回取得時に保存された要点です。',
      },
    ],
  },
}

export const Ready: Story = {
  name: '取得済み資料を一覧に表示する',
  args: {
    sources: [readySource],
  },
}

export const NewlyAdded: Story = {
  name: 'デスクトップでは新規表示を資料のタイトル行に置く',
  tags: ['desktop-only'],
  args: {
    seenAt: '2026-02-01T00:00:00.000Z',
    sources: [
      {
        ...readySource,
        id: 'source-old',
        title: '前から登録している資料',
        addedAt: '2026-01-15T00:00:00.000Z',
      },
      {
        ...readySource,
        id: 'source-new',
        title: '新しく足された資料',
        addedAt: '2026-02-02T00:00:00.000Z',
      },
    ],
  },
}

export const MobileList: Story = {
  name: 'iPhone では新規表示をメタデータ行の末尾に置く',
  tags: ['mobile-only'],
  args: {
    isMobile: true,
    seenAt: '2026-02-01T00:00:00.000Z',
    sources: [
      {
        ...readySource,
        title: 'これは幅が狭いモバイル表示で省略されるほど長い資料タイトルです',
        url: 'https://research.example.invalid/a/long/path',
        addedAt: '2026-02-02T00:00:00.000Z',
      },
    ],
    evidence: [
      { sourceId: readySource.id, needsReview: false, edited: false },
      { sourceId: readySource.id, needsReview: true, edited: true },
    ],
  },
}

export const ImportingExisting: Story = {
  name: '既存資料の本文を更新している間は、行に取り込み中と表示する',
  args: {
    sources: [readySource],
    pending: [{ id: readySource.id, label: readySource.title }],
  },
}

export const Error: Story = {
  name: '資料を登録できない理由を表示する',
  args: {
    error: '資料ページを取得できませんでした。',
  },
}

export const WithEvidence: Story = {
  name: '資料ごとに、根拠にした文と要確認と確認後に編集した文の数を表示する',
  args: {
    sources: [
      readySource,
      {
        ...readySource,
        id: 'source-b',
        title: '利用者調査の報告',
        url: 'https://survey.example.invalid/2026',
        checkedAt: '2026-01-10T00:00:00.000Z',
      },
      {
        ...readySource,
        id: 'source-c',
        title: '会員向けの解説',
        url: 'https://members.example.invalid/guide',
        status: 'unavailable',
        summary: '',
      },
    ],
    evidence: [
      { sourceId: 'source-a', needsReview: false, edited: false },
      { sourceId: 'source-a', needsReview: true, edited: true },
      { sourceId: 'source-b', needsReview: false, edited: false },
    ],
    pending: [{ id: 'pending-a', label: 'data.example.invalid/2026' }],
  },
}
