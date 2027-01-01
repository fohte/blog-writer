import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticleEditorImportBanner } from '#components/article-editor-import-banner'

const meta = {
  title: 'Editor/ArticleEditorImportBanner',
  component: ArticleEditorImportBanner,
  args: {
    kind: 'github',
    mobile: false,
    onOpenDiff: () => {},
    onImport: () => {},
    onUndo: () => {},
  },
  decorators: [
    (Story) => (
      <div className="mx-auto w-full max-w-175">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ArticleEditorImportBanner>

export default meta
type Story = StoryObj<typeof meta>

export const GithubChanges: Story = {
  name: 'the desktop editor offers to show or import changes made on GitHub.',
  tags: ['desktop-only'],
}

export const BothChanged: Story = {
  name: 'the desktop editor only offers the diff when both sides changed.',
  args: { kind: 'both' },
  tags: ['desktop-only'],
}

export const Imported: Story = {
  name: 'the desktop editor offers to undo an import.',
  args: { kind: 'imported' },
  tags: ['desktop-only'],
}

export const PhoneGithubChanges: Story = {
  name: 'the phone editor offers to show or import changes made on GitHub.',
  args: { mobile: true },
  tags: ['mobile-only'],
}

export const PhoneBothChanged: Story = {
  name: 'the phone editor only offers the diff when both sides changed.',
  args: { kind: 'both', mobile: true },
  tags: ['mobile-only'],
}

export const PhoneImported: Story = {
  name: 'the phone editor offers to undo an import.',
  args: { kind: 'imported', mobile: true },
  tags: ['mobile-only'],
}
