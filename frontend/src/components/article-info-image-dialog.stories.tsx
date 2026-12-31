import type { Meta, StoryObj } from '@storybook/react-vite'

import {
  ArticleInfoImageDialog,
  type ArticleInfoImageListState,
} from '#components/article-info-image-dialog'
import type { ExportDestination } from '#lib/article-export-api'

const destination: ExportDestination = {
  id: 'sample-site',
  repository: 'example/site',
  base_branch: 'main',
  path_template: 'posts/{slug}.md',
  article_url_template: null,
  format: 'markdown',
  frontmatter_template: 'title: {{ title }}',
  frontmatter_fields: [
    { key: 'sample-image', label: 'Sample image', type: 'image' },
  ],
}

const placeholderImage =
  'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="240" height="126"%3E%3Crect width="240" height="126" fill="%23252525"/%3E%3Cpath d="M32 92 90 40l38 34 28-22 52 40" fill="none" stroke="%23fafafa" stroke-width="3"/%3E%3C/svg%3E'
const sampleImages = [
  'sample-file.svg',
  'another-file.svg',
  'third-file.svg',
  'fourth-file.svg',
  'fifth-file.svg',
  'sixth-file.svg',
].map((name) => ({ name, url: placeholderImage }))

type StoryArgs = {
  state: ArticleInfoImageListState
  selectedFilename?: string
}

function ImageDialogPreview({ state, selectedFilename }: StoryArgs) {
  return (
    <ArticleInfoImageDialog
      destination={destination}
      onClear={() => {}}
      onClose={() => {}}
      onRetry={() => {}}
      onSelect={() => {}}
      open
      selectedFilename={selectedFilename}
      state={state}
    />
  )
}

const meta = {
  title: 'Article info/Image dialog',
  render: (args) => <ImageDialogPreview {...args} />,
  args: {
    state: { kind: 'loading' },
  },
} satisfies Meta<StoryArgs>

export default meta
type Story = StoryObj<typeof meta>

export const Loading: Story = {
  name: '画像の一覧を読み込んでいます',
  args: { state: { kind: 'loading' } },
}

export const Failed: Story = {
  name: '画像の一覧を読み込めませんでした',
  args: { state: { kind: 'error' }, selectedFilename: 'sample-file.svg' },
}

export const Empty: Story = {
  name: '画像がまだありません',
  args: {
    state: {
      kind: 'loaded',
      result: { directory: 'sample/assets', images: [] },
    },
  },
}

export const EmptyWithSavedImage: Story = {
  name: 'フォルダーが空でも保存済み画像を削除できます',
  args: {
    state: {
      kind: 'loaded',
      result: { directory: 'sample/assets', images: [] },
    },
    selectedFilename: 'sample-file.svg',
  },
}

export const ImagesAvailableWithoutSelection: Story = {
  name: '一覧から初めて画像を選べます',
  args: {
    state: {
      kind: 'loaded',
      result: {
        directory: 'sample/assets',
        images: sampleImages,
      },
    },
  },
}

export const ImagesAvailable: Story = {
  name: '画像を選べます',
  args: {
    state: {
      kind: 'loaded',
      result: {
        directory: 'sample/assets',
        images: sampleImages,
      },
    },
    selectedFilename: 'sample-file.svg',
  },
}

export const SelectedImageIsMissing: Story = {
  name: '選んである画像が一覧にありません',
  args: {
    state: {
      kind: 'loaded',
      result: {
        directory: 'sample/assets',
        images: [{ name: 'another-file.svg', url: placeholderImage }],
      },
    },
    selectedFilename: 'sample-file.svg',
  },
}
