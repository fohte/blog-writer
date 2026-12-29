import type { Meta, StoryObj } from '@storybook/react-vite'

import { SourceDetailView } from '#components/source-detail-view'

const source = {
  id: 'source-a',
  kind: 'url',
  title: '資料の本文',
  url: 'https://research.example.invalid/brief',
  fileName: null,
  checkedAt: '2026-12-10T00:00:00.000Z',
  publishedAt: null,
  status: 'ready',
  summary: '調査内容の概要を説明しています。',
  addedAt: null,
} as const

const finding = {
  id: 'finding-a',
  sourceId: source.id,
  text: '確認できた結果を要点として示します。',
  quote: '記録された本文から抜き出した引用です。',
} as const

const anotherFinding = {
  id: 'finding-b',
  sourceId: source.id,
  text: '調査方法の条件を要点として示します。',
  quote: '記録された本文には複数の条件が記載されています。',
} as const

const body = `# 資料の本文

本文は Markdown の記号を残して表示します。

## 条件

- 例の項目を記載します。
- 別の例の項目を記載します。`

const meta = {
  component: SourceDetailView,
  args: {
    source,
    findings: [finding, anotherFinding],
    editedEvidenceCount: 1,
    bodyState: { kind: 'loaded', body },
    isMobile: false,
    onBack: () => {},
    onClose: () => {},
    onRetry: () => {},
  },
} satisfies Meta<typeof SourceDetailView>

export default meta
type Story = StoryObj<typeof meta>

export const Loaded: Story = {
  name: '保存済みの本文を要約と要点の下に表示する',
  tags: ['desktop-only'],
}

export const AnalysisFailed: Story = {
  name: '要約生成に失敗しても保存済みの要点と本文を表示する',
  args: {
    source: {
      ...source,
      status: 'analysisFailed',
      summary: '前回の調査で確認した同期結果をまとめています。',
    },
    findings: [
      {
        ...finding,
        text: '前回保存した確認結果を表示しています。',
      },
      anotherFinding,
    ],
    bodyState: {
      kind: 'loaded',
      body: `# 保存された調査結果

解析に失敗しても、保存済みの本文は読み返せます。

## 以前の確認内容

- 保存済みの要点を引き続き確認できます。`,
    },
  },
  tags: ['desktop-only'],
}

export const Mobile: Story = {
  name: 'iPhone で資料の本文を全画面に表示する',
  args: { isMobile: true },
  tags: ['mobile-only'],
  decorators: [
    (Story) => (
      <div className="relative h-dvh w-full max-w-97.5 transform-gpu overflow-hidden border border-border">
        <Story />
      </div>
    ),
  ],
}

export const WithoutSummaryAndFindings: Story = {
  name: '要約と要点がない資料は本文だけを表示する',
  args: {
    source: { ...source, summary: '' },
    findings: [],
  },
  tags: ['desktop-only'],
}

export const Loading: Story = {
  name: '本文を読み込んでいる状態を表示する',
  args: { bodyState: { kind: 'loading' } },
  tags: ['desktop-only'],
}

export const Offline: Story = {
  name: 'オフラインでは接続後に本文を読めると案内する',
  args: { bodyState: { kind: 'offline' } },
  tags: ['desktop-only'],
}

export const Failed: Story = {
  name: '読み込みに失敗した本文を再試行できる',
  args: { bodyState: { kind: 'error' } },
  tags: ['desktop-only'],
}

export const MobileLoading: Story = {
  name: 'iPhone で本文の読み込み中を表示する',
  args: { bodyState: { kind: 'loading' }, isMobile: true },
  tags: ['mobile-only'],
}

export const MobileOffline: Story = {
  name: 'iPhone で接続後に本文を読めると案内する',
  args: { bodyState: { kind: 'offline' }, isMobile: true },
  tags: ['mobile-only'],
}

export const MobileFailed: Story = {
  name: 'iPhone で本文の読み込みを再試行できる',
  args: { bodyState: { kind: 'error' }, isMobile: true },
  tags: ['mobile-only'],
}
