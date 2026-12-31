import type { Meta, StoryObj } from '@storybook/react-vite'
import { http, HttpResponse } from 'msw'

import { ArticleInfoFields } from '#components/article-info-fields'
import type { ExportDestination } from '#lib/article-export-api'
import type { Article } from '#lib/sync-client'

type StoryArgs = {
  state:
    | 'populated'
    | 'empty'
    | 'loading'
    | 'loading-empty'
    | 'invalid-yaml'
    | 'missing-destination'
    | 'destination-error'
    | 'no-fields'
    | 'no-image-field'
    | 'export-disabled'
  repeatedFields: boolean
}

const destination: ExportDestination = {
  id: 'sample-site',
  repository: 'example/site',
  base_branch: 'main',
  path_template: 'posts/{slug}.md',
  article_url_template: null,
  format: 'markdown',
  frontmatter_template: 'title: {{ title }}\ndate: {{ date }}',
  frontmatter_fields: [
    { key: 'sample-summary', label: 'Summary', type: 'text' },
    { key: 'sample-labels', label: 'Labels', type: 'list' },
    { key: 'sample-image', label: 'Cover', type: 'image' },
  ],
}

const repeatedDestination: ExportDestination = {
  ...destination,
  frontmatter_fields: [
    ...destination.frontmatter_fields,
    { key: 'sample-secondary', label: 'Secondary summary', type: 'text' },
    { key: 'sample-more-labels', label: 'More labels', type: 'list' },
  ],
}

const placeholderImage =
  'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="240" height="126"%3E%3Crect width="240" height="126" fill="%23252525"/%3E%3Cpath d="M32 92 90 40l38 34 28-22 52 40" fill="none" stroke="%23fafafa" stroke-width="3"/%3E%3C/svg%3E'

function makeArticle(state: StoryArgs['state']): Article {
  return {
    id: 'sample-article',
    createdAt: new Date(2030, 0, 1).getTime(),
    title: 'A sample article',
    ...(state === 'missing-destination'
      ? { exportDestinationId: 'removed-site' }
      : { exportDestinationId: 'sample-site' }),
    ...(state === 'populated'
      ? {
          exportFrontmatter:
            "sample-summary: 'A short introduction'\nsample-labels:\n  - 'sample-one'\n  - 'sample-two'\nsample-image: 'sample-file.svg'\n",
        }
      : state === 'invalid-yaml'
        ? { exportFrontmatter: 'sample-summary: [\n' }
        : state === 'loading-empty'
          ? {}
          : { exportFrontmatter: '' }),
  }
}

function InfoFieldsPreview({ state, repeatedFields }: StoryArgs) {
  const currentDestination = repeatedFields ? repeatedDestination : destination
  return (
    <div className="mx-auto w-full max-w-175 p-4">
      <ArticleInfoFields
        article={makeArticle(state)}
        destinations={
          state === 'no-fields'
            ? [{ ...destination, frontmatter_fields: [] }]
            : state === 'no-image-field'
              ? [
                  {
                    ...destination,
                    frontmatter_fields: destination.frontmatter_fields.filter(
                      ({ type }) => type !== 'image',
                    ),
                  },
                ]
              : state === 'export-disabled'
                ? []
                : [currentDestination]
        }
        destinationState={
          state === 'loading' || state === 'loading-empty'
            ? 'loading'
            : state === 'export-disabled'
              ? 'disabled'
              : state === 'destination-error'
                ? 'error'
                : 'loaded'
        }
        onOpenPublish={() => {}}
        onRetryDestinations={() => {}}
        onSaveField={() => false}
      />
    </div>
  )
}

const meta = {
  title: 'Article info/Fields',
  render: (args) => <InfoFieldsPreview {...args} />,
  args: { state: 'populated', repeatedFields: false },
  parameters: {
    msw: [
      http.get(
        '/api/export/:destinationId/frontmatter-fields/:key/images',
        () =>
          HttpResponse.json({
            directory: 'sample/assets',
            images: [{ name: 'sample-file.svg', url: placeholderImage }],
          }),
      ),
    ],
  },
} satisfies Meta<StoryArgs>

export default meta
type Story = StoryObj<typeof meta>

export const Populated: Story = {
  name: '記事の情報が表示されています',
  args: { state: 'populated', repeatedFields: false },
}

export const Empty: Story = {
  name: 'まだ何も入力していません',
  args: { state: 'empty', repeatedFields: false },
}

export const Loading: Story = {
  name: '公開先を読み込んでいます',
  args: { state: 'loading', repeatedFields: false },
}

export const LoadingWithoutSavedFields: Story = {
  name: '未入力の記事では低い枠を表示します',
  args: { state: 'loading-empty', repeatedFields: false },
}

export const InvalidYaml: Story = {
  name: 'YAML を読み込めませんでした',
  args: { state: 'invalid-yaml', repeatedFields: false },
}

export const DestinationWasRemoved: Story = {
  name: '公開先が設定から削除されています',
  args: { state: 'missing-destination', repeatedFields: false },
}

export const DestinationRequestFailed: Story = {
  name: '公開先を読み込めませんでした',
  args: { state: 'destination-error', repeatedFields: false },
}

export const RepeatedTypes: Story = {
  name: '同じ種類の項目が複数あります',
  args: { state: 'empty', repeatedFields: true },
}

export const DestinationHasNoFields: Story = {
  name: '公開先に表示する項目がありません',
  args: { state: 'no-fields', repeatedFields: false },
}

export const DestinationHasNoImageField: Story = {
  name: '公開先に画像の項目がありません',
  args: { state: 'no-image-field', repeatedFields: false },
}

export const ExportIsDisabled: Story = {
  name: 'サーバーで公開機能が無効です',
  args: { state: 'export-disabled', repeatedFields: false },
}
