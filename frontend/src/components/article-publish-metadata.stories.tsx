import type { Meta, StoryObj } from '@storybook/react-vite'

import type { PublishFrontmatterIssue } from '#article/publish-frontmatter-fields'
import { ArticlePublishMetadata } from '#components/article-publish-metadata'
import type { ExportDestination } from '#lib/article-export-api'

type Field = ExportDestination['frontmatter_fields'][number]
type StoryArgs = {
  fields: Field[]
  values: Record<string, string | string[] | undefined>
  issue?: PublishFrontmatterIssue
  dateUnavailable: boolean
  initialYamlOpen?: boolean
  frontmatter: string
  onChange: (frontmatter: string) => void
  onBackToArticle: () => void
}

const fields: Field[] = [
  { key: 'sample-summary', label: 'Summary', type: 'text' },
  { key: 'sample-tags', label: 'Topics', type: 'list' },
]

const meta = {
  component: ArticlePublishMetadata,
  args: {
    fields,
    values: {
      'sample-summary': 'A concise description of this sample article.',
      'sample-tags': ['sample-one', 'sample-two'],
    },
    dateUnavailable: false,
    frontmatter:
      'sample-summary: {{ title }}\nsample-tags: [sample-one, sample-two]',
    onChange: () => {},
    onBackToArticle: () => {},
  },
  render: (args) => (
    <div className="mx-auto w-full max-w-175 p-4">
      <ArticlePublishMetadata {...args} />
    </div>
  ),
} satisfies Meta<StoryArgs>

export default meta
type Story = StoryObj<typeof meta>

export const CardWithYamlClosed: Story = {
  name: 'カードとリンクを表示し YAML を閉じています',
}

export const YamlOpen: Story = {
  name: '日付の形式エラーがあり、カードの下で YAML を開いています',
  args: {
    dateUnavailable: true,
  },
}

export const YamlOpenWithoutDateError: Story = {
  name: '日付の形式エラーがなく、YAML を開いています',
  args: { initialYamlOpen: true },
}

export const PublishedArticleYamlOpen: Story = {
  name: '公開済みの記事で YAML を開き、内容を 2 行で表示しています',
  args: {
    initialYamlOpen: true,
    values: {
      'sample-summary':
        'A concise description of this sample article.\nIt wraps onto a second line.',
      'sample-tags': ['sample-one', 'sample-two'],
    },
    frontmatter:
      'sample-summary: {{ title }}\nsample-tags: [sample-one, sample-two]\ndate: 2033-05-02T10:20:00Z',
    templateFrontmatter:
      'sample-summary: {{ title }}\nsample-tags: [sample-one, sample-two]',
    lockedDateLine: 'date: 2033-05-02T10:20:00Z',
  },
}

export const DateErrorWithYamlClosed: Story = {
  name: 'YAML を閉じても日付の形式エラーを表示しています',
  args: {
    dateUnavailable: true,
    initialYamlOpen: false,
  },
}

export const TextFieldError: Story = {
  name: '項目の値に文字以外が入っています',
  args: {
    issue: { kind: 'text', label: 'Summary' },
    frontmatter:
      'sample-summary: [sample-one, sample-two]\nsample-tags: [sample-one, sample-two]',
  },
}

export const ListFieldError: Story = {
  name: '複数の値を一覧形式に直す必要があります',
  args: {
    issue: { kind: 'list', label: 'Topics' },
    frontmatter: 'sample-summary: sample description\nsample-tags: sample-one',
  },
}

export const YamlError: Story = {
  name: 'YAML の 3 行目を読めません',
  args: {
    issue: { kind: 'yaml', line: 3 },
    frontmatter:
      "sample-summary: {{ title }}\nsample-tags: [sample-one, sample-two]\nsample-extra: 'unterminated",
  },
}

export const NoConfiguredFields: Story = {
  name: '項目の設定がない公開先で YAML を表示しています',
  args: {
    fields: [],
    values: {},
    frontmatter: 'sample-summary: {{ title }}',
  },
}

export const Busy: Story = {
  name: 'PR の作成中に YAML を閉じています',
  args: { disabled: true },
}
