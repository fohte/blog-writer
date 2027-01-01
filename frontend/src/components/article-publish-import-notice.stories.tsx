import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticlePublishImportNotice } from '#components/article-publish-import-notice'

const meta = {
  component: ArticlePublishImportNotice,
  args: {
    changes: [
      {
        id: 'frontmatter:summary',
        label: '概要',
        kind: 'frontmatter',
        githubValue: 'A short fictional summary.',
        bodyValue: 'An earlier fictional summary.',
        conflict: false,
      },
    ],
    bodyChanges: [],
    choices: {},
    bodyChanged: false,
    imported: false,
    undoAvailable: false,
    canImport: true,
    onChoose: () => undefined,
    expandedIds: [],
    onToggleExpanded: () => undefined,
    onImport: () => undefined,
    onUndo: () => undefined,
  },
} satisfies Meta<typeof ArticlePublishImportNotice>

export default meta
type Story = StoryObj<typeof meta>

export const GithubChangesAreReadyToImport: Story = {
  name: 'GitHub changes can be imported without a conflict',
}

export const ConflictingChangesNeedAChoice: Story = {
  name: 'both sides changed the same summary differently',
  args: {
    changes: [
      {
        id: 'frontmatter:summary',
        label: '概要',
        kind: 'frontmatter',
        githubValue: 'A new fictional summary.',
        bodyValue: 'A different fictional summary.',
        conflict: true,
      },
    ],
    bodyChanged: true,
    canImport: false,
  },
}

export const SeveralConflictsShowTheirNames: Story = {
  name: 'several conflicts show each field name',
  args: {
    changes: [
      {
        id: 'frontmatter:summary',
        label: '概要',
        kind: 'frontmatter',
        githubValue: 'A new fictional summary.',
        bodyValue: 'A different fictional summary.',
        conflict: true,
      },
      {
        id: 'body:1',
        label: '本文',
        kind: 'body',
        githubValue: 'A fictional paragraph from GitHub.',
        bodyValue: 'A different fictional paragraph.',
        conflict: true,
      },
      {
        id: 'frontmatter:topics',
        label: 'topics',
        kind: 'frontmatter',
        githubValue: 'A fictional topic list.',
        bodyValue: 'An earlier fictional topic list.',
        conflict: true,
      },
    ],
    canImport: false,
  },
}

export const LongChangesCanBeExpanded: Story = {
  name: 'long changes show a separate expand control',
  args: {
    changes: [
      {
        id: 'body:2',
        label: '本文',
        kind: 'body',
        githubValue: [
          'A fictional first line.',
          'A fictional second line.',
          'A fictional third line.',
          'A fictional fourth line.',
          'A fictional fifth line.',
          'A fictional sixth line.',
          'A fictional seventh line.',
          'A fictional eighth line.',
        ].join('\n'),
        bodyValue: 'An earlier fictional paragraph.',
        conflict: true,
      },
    ],
    canImport: false,
  },
}

export const TheImportedChangesCanBeUndone: Story = {
  name: 'the imported GitHub changes can be undone',
  args: {
    imported: true,
    undoAvailable: true,
  },
}

export const ImportedChangesLeaveLocalEdits: Story = {
  name: 'the import is complete while local changes remain',
  args: {
    imported: true,
    undoAvailable: true,
    bodyChanged: true,
  },
}
