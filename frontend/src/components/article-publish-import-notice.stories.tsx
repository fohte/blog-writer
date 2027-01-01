import type { Meta, StoryObj } from '@storybook/react-vite'

import type { ArticlePublishImportChange } from '#article/article-publish-import'
import { ArticlePublishImportNotice } from '#components/article-publish-import-notice'

const frontmatterFields = [
  { key: 'sample-summary', type: 'text' },
  { key: 'sample-tags', type: 'list' },
] as const

const summaryConflict: ArticlePublishImportChange = {
  id: 'frontmatter:sample-summary',
  label: '説明',
  kind: 'frontmatter',
  githubValue: '公開先側で更新した、架空の記事の説明です。',
  bodyValue: '本文側で更新した、別の架空の記事の説明です。',
  conflict: true,
}

const meta = {
  component: ArticlePublishImportNotice,
  args: {
    changes: [
      {
        id: 'body:0',
        label: '本文',
        kind: 'body',
        githubValue: '公開先側にある架空の段落です。',
        bodyValue: '本文にある架空の段落です。',
        conflict: false,
      },
    ],
    bodyChanges: [],
    choices: {},
    bodyChanged: false,
    imported: false,
    undoAvailable: false,
    canImport: true,
    frontmatterFields: [...frontmatterFields],
    pull: { number: 42, url: 'https://github.com/example/blog/pull/42' },
    publishedArticle: false,
    expandedIds: [],
    onChoose: () => undefined,
    onToggleExpanded: () => undefined,
    onImport: () => undefined,
    onUndo: () => undefined,
    onSkip: () => undefined,
    canSkip: true,
  },
} satisfies Meta<typeof ArticlePublishImportNotice>

export default meta
type Story = StoryObj<typeof meta>

export const GitHubOnly: Story = {
  name: 'the remote change can be imported or skipped for this pull request.',
}

export const BothSides: Story = {
  name: 'the same field changed on GitHub and in the article.',
  args: {
    changes: [summaryConflict],
    bodyChanges: [
      {
        id: 'body:frontmatter:sample-summary',
        label: '説明',
        kind: 'frontmatter',
        githubValue: '前回そろえた架空の説明です。',
        bodyValue: '本文側だけで変えた架空の説明です。',
        conflict: false,
      },
    ],
    bodyChanged: true,
    canImport: false,
  },
}

export const ManyChoices: Story = {
  name: 'several fields need a choice before the import can continue.',
  args: {
    changes: [
      summaryConflict,
      {
        id: 'frontmatter:sample-tags',
        label: 'タグ',
        kind: 'frontmatter',
        githubValue: '[\n  "sample-one",\n  "sample-two"\n]',
        bodyValue: '[\n  "sample-one",\n  "sample-two",\n  "sample-three"\n]',
        conflict: true,
      },
      {
        id: 'body:0',
        label: '本文',
        kind: 'body',
        githubValue: undefined,
        bodyValue: '本文に残っている架空の段落です。',
        conflict: true,
      },
      {
        id: 'body:1',
        label: '本文',
        kind: 'body',
        githubValue: '公開先側で更新した架空の段落です。',
        bodyValue: '本文側で更新した別の架空の段落です。',
        conflict: true,
      },
    ],
    bodyChanges: [
      {
        id: 'body:frontmatter:sample-summary',
        label: '説明',
        kind: 'frontmatter',
        githubValue: '前回そろえた架空の説明です。',
        bodyValue: '本文側だけで変えた架空の説明です。',
        conflict: false,
      },
    ],
    bodyChanged: true,
    canImport: false,
  },
}

export const Imported: Story = {
  name: 'the remote changes were imported and can be undone.',
  args: {
    imported: true,
    undoAvailable: true,
  },
}
