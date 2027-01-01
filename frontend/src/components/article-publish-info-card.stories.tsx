import type { Meta, StoryObj } from '@storybook/react-vite'

import type { FrontmatterFieldPreview } from '#components/article-info-field-view'
import { ArticlePublishInfoCard } from '#components/article-publish-info-card'
import type { ExportDestination } from '#lib/article-export-api'

type Field = ExportDestination['frontmatter_fields'][number]
type StoryArgs = {
  fields: Field[]
  values: Record<string, string | string[] | undefined>
  imagePreviews?: Record<string, FrontmatterFieldPreview | undefined>
}

const fields: Field[] = [
  { key: 'sample-summary', label: 'Summary', type: 'text' },
  { key: 'sample-tags', label: 'Topics', type: 'list' },
  { key: 'sample-cover', label: 'Cover', type: 'image' },
]

const placeholderImage =
  'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="240" height="126"%3E%3Crect width="240" height="126" fill="%23252525"/%3E%3Cpath d="M32 92 90 40l38 34 28-22 52 40" fill="none" stroke="%23fafafa" stroke-width="3"/%3E%3C/svg%3E'

const meta = {
  component: ArticlePublishInfoCard,
  args: {
    fields,
    values: {
      'sample-summary': 'A concise description of this sample article.',
      'sample-tags': ['sample-one', 'sample-two'],
      'sample-cover': 'sample-cover.svg',
    },
    imagePreviews: {
      'sample-cover': {
        kind: 'ready',
        filename: 'sample-cover.svg',
        url: placeholderImage,
      },
    },
  },
  render: (args) => (
    <div className="mx-auto w-full max-w-175 p-4">
      <ArticlePublishInfoCard {...args} />
    </div>
  ),
} satisfies Meta<StoryArgs>

export default meta
type Story = StoryObj<typeof meta>

export const Ready: Story = {
  name: '記事の情報カードを表示しています',
}

export const Empty: Story = {
  name: '未入力の項目と画像なしを表示しています',
  args: {
    values: {
      'sample-summary': undefined,
      'sample-tags': undefined,
      'sample-cover': undefined,
    },
  },
}

export const LoadingImage: Story = {
  name: '画像を読み込んでいます',
  args: {
    imagePreviews: {
      'sample-cover': { kind: 'loading', filename: 'sample-cover.svg' },
    },
  },
}

export const MissingImage: Story = {
  name: 'ブログに画像がありません',
  args: {
    imagePreviews: {
      'sample-cover': { kind: 'missing', filename: 'sample-cover.svg' },
    },
  },
}

export const ImageRequestFailed: Story = {
  name: '画像を読み込めませんでした',
  args: {
    imagePreviews: {
      'sample-cover': { kind: 'error', filename: 'sample-cover.svg' },
    },
  },
}

export const RepeatedFields: Story = {
  name: '同じ種類の項目を設定順に表示しています',
  args: {
    fields: [
      ...fields,
      { key: 'sample-subtitle', label: 'Caption', type: 'text' },
      { key: 'sample-more-tags', label: 'Groups', type: 'list' },
      { key: 'sample-other-image', label: 'Alternate art', type: 'image' },
    ],
    values: {
      'sample-summary': 'A concise description of this sample article.',
      'sample-tags': ['sample-one', 'sample-two'],
      'sample-cover': 'sample-cover.svg',
      'sample-subtitle': 'A second text value.',
      'sample-more-tags': ['sample-three'],
      'sample-other-image': undefined,
    },
  },
}
