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

const githubOnly: ArticlePublishImportChange = {
  id: 'body:github-only',
  label: '本文',
  kind: 'body',
  githubValue: 'A revised fictional paragraph from GitHub.',
  bodyValue: 'An earlier fictional paragraph from the shared version.',
  conflict: false,
}

const bodyOnly: ArticlePublishImportChange = {
  id: 'body:body-only',
  label: '本文',
  kind: 'body',
  githubValue: undefined,
  bodyValue: 'A paragraph added only in the article.',
  conflict: false,
}

const paragraphConflict: ArticlePublishImportChange = {
  id: 'body:paragraph-conflict',
  label: '本文',
  kind: 'body',
  githubValue: 'A paragraph changed on the fictional destination.',
  bodyValue: 'A different paragraph changed in the fictional article.',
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
    showSkipWarning: true,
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
  name: 'both sides changed one paragraph and ask for a choice.',
  args: {
    changes: [githubOnly, paragraphConflict],
    bodyChanges: [bodyOnly],
    bodyChanged: true,
    canImport: false,
  },
}

export const ManyChoices: Story = {
  name: 'independent changes and four conflicts are shown together.',
  args: {
    changes: [
      githubOnly,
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
        id: 'body:code-conflict',
        label: 'コード',
        kind: 'body',
        githubValue: '```ts\nconst source = "github"\n```',
        bodyValue: '```ts\nconst source = "article"\n```',
        conflict: true,
      },
      {
        id: 'body:deleted-paragraph',
        label: '本文',
        kind: 'body',
        githubValue: undefined,
        bodyValue: '本文に残っている架空の段落です。',
        conflict: true,
      },
    ],
    bodyChanges: [bodyOnly],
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
