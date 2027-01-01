import type { Meta, StoryObj } from '@storybook/react-vite'

import type { FrontmatterFieldValue } from '#article/frontmatter-fields'
import {
  ArticleInfoFieldView,
  type FrontmatterFieldPreview,
} from '#components/article-info-field-view'
import type { ExportDestination } from '#lib/article-export-api'

type FrontmatterField = ExportDestination['frontmatter_fields'][number]

type StoryArgs = {
  field: FrontmatterField
  repeated: boolean
  value: FrontmatterFieldValue
  editing: boolean
  draft: string
  preview?: FrontmatterFieldPreview
}

const placeholderImage =
  'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="240" height="126"%3E%3Crect width="240" height="126" fill="%23252525"/%3E%3Cpath d="M32 92 90 40l38 34 28-22 52 40" fill="none" stroke="%23fafafa" stroke-width="3"/%3E%3C/svg%3E'

function FieldPreview({
  field,
  repeated,
  value,
  editing,
  draft,
  preview,
}: StoryArgs) {
  return (
    <div className="mx-auto w-full max-w-175 p-4">
      <ArticleInfoFieldView
        draft={draft}
        editing={editing}
        field={field}
        inputId="sample-field"
        onDraftChange={() => {}}
        onListBlur={() => {}}
        onListKeyDown={() => {}}
        onOpenImage={() => {}}
        onRemoveListItem={() => {}}
        onStartEdit={() => {}}
        onTextBlur={() => {}}
        onTextKeyDown={() => {}}
        preview={preview}
        repeated={repeated}
        value={value}
      />
    </div>
  )
}

const meta = {
  title: 'Article info/Field view',
  render: (args) => <FieldPreview {...args} />,
  args: {
    field: { key: 'sample-summary', label: 'Summary', type: 'text' },
    repeated: false,
    value: 'A short introduction',
    editing: false,
    draft: '',
  },
} satisfies Meta<StoryArgs>

export default meta
type Story = StoryObj<typeof meta>

export const Text: Story = {
  name: '入力済みのテキスト項目を表示しています',
  args: {
    field: { key: 'sample-summary', label: 'Summary', type: 'text' },
    value:
      'この記事の背景と手順を整理し、設計で迷った点や確認した結果をまとめます。あわせて、実装の進め方と次に見直す点も記録します。',
  },
}

export const EmptyText: Story = {
  name: '未入力のテキスト項目を表示しています',
  args: {
    field: { key: 'sample-summary', label: 'Summary', type: 'text' },
    value: undefined,
  },
}

export const EditingText: Story = {
  name: 'テキスト項目を編集中です',
  args: {
    field: { key: 'sample-summary', label: 'Summary', type: 'text' },
    editing: true,
    draft:
      'この記事の背景と手順を整理し、設計で迷った点や確認した結果をまとめます。あわせて、実装の進め方と次に見直す点も記録します。',
  },
}

export const List: Story = {
  name: '入力済みのリスト項目を表示しています',
  args: {
    field: { key: 'sample-labels', label: 'Labels', type: 'list' },
    value: ['sample-one', 'sample-two'],
  },
}

export const EditingList: Story = {
  name: 'リスト項目を編集中です',
  args: {
    field: { key: 'sample-labels', label: 'Labels', type: 'list' },
    value: ['sample-one'],
    editing: true,
    draft: 'sample-new',
  },
}

export const Image: Story = {
  name: '選択した画像を表示しています',
  args: {
    field: { key: 'sample-image', label: 'Cover', type: 'image' },
    value: 'sample-file.svg',
    preview: {
      kind: 'ready',
      filename: 'sample-file.svg',
      url: placeholderImage,
    },
  },
}

export const EmptyImage: Story = {
  name: '画像をまだ選んでいません',
  args: {
    field: { key: 'sample-image', label: 'Cover', type: 'image' },
    value: undefined,
  },
}

export const LoadingImage: Story = {
  name: '選択した画像を読み込んでいます',
  args: {
    field: { key: 'sample-image', label: 'Cover', type: 'image' },
    value: 'sample-file.svg',
    preview: { kind: 'loading', filename: 'sample-file.svg' },
  },
}

export const MissingImage: Story = {
  name: '保存済みの画像が一覧にありません',
  args: {
    field: { key: 'sample-image', label: 'Cover', type: 'image' },
    value: 'sample-file.svg',
    preview: { kind: 'missing', filename: 'sample-file.svg' },
  },
}

export const ImageRequestFailed: Story = {
  name: '画像の一覧を読み込めませんでした',
  args: {
    field: { key: 'sample-image', label: 'Cover', type: 'image' },
    value: 'sample-file.svg',
    preview: { kind: 'error', filename: 'sample-file.svg' },
  },
}
