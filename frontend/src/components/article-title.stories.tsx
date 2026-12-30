import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticleSlug } from '#components/article-slug'
import { ArticleTitle } from '#components/article-title'

const desktopSlug = <ArticleSlug onSlugChange={() => true} slug="field-notes" />
const phoneSlug = (
  <ArticleSlug mobile onSlugChange={() => true} slug="field-notes" />
)

const proposal = {
  id: 'title-proposal',
  original: 'Sync notes',
  replacement: 'Building a small sync server without conflict dialogs',
  note: 'The title does not say what the article argues.',
  open: false,
  presentation: 'inline' as const,
  onOpen: () => {},
  onAccept: () => {},
  onReject: () => {},
}

const navigation = {
  current: 1,
  total: 3,
  onNext: () => {},
  onPrevious: () => {},
}

const meta = {
  title: 'Editor/ArticleTitle',
  component: ArticleTitle,
  args: {
    title: 'Sync notes',
    belowTitle: desktopSlug,
    onTitleChange: () => {},
    proposal,
  },
  decorators: [
    (Story) => (
      <div className="px-12 py-8">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ArticleTitle>

export default meta
type Story = StoryObj<typeof meta>

export const Closed: Story = {
  name: 'the title field is marked as having a suggestion.',
  tags: ['desktop-only'],
}

export const ClosedEmpty: Story = {
  name: 'the empty title field shows only the suggestion marker.',
  args: { title: '', proposal: { ...proposal, original: '' } },
  tags: ['desktop-only'],
}

export const ClosedPhone: Story = {
  name: 'the phone layout puts the suggestion marker above the title.',
  args: {
    belowTitle: phoneSlug,
    proposal: { ...proposal, presentation: 'sheet' },
  },
  tags: ['mobile-only'],
}

export const Open: Story = {
  name: 'the open suggestion shows the difference in place of the title field.',
  args: { proposal: { ...proposal, open: true, navigation } },
  tags: ['desktop-only'],
}

export const OpenNewTitle: Story = {
  name: 'the open suggestion for an empty title offers to add one.',
  args: { title: '', proposal: { ...proposal, original: '', open: true } },
  tags: ['desktop-only'],
}

export const OpenRewritten: Story = {
  name: 'the open suggestion warns that the title was rewritten after it was made.',
  args: {
    title: 'Sync memos',
    proposal: { ...proposal, open: true },
  },
  tags: ['desktop-only'],
}

export const OpenPhone: Story = {
  name: 'the phone layout puts the title suggestion actions in a bottom sheet.',
  args: {
    belowTitle: phoneSlug,
    proposal: {
      ...proposal,
      open: true,
      presentation: 'sheet',
      navigation,
    },
  },
  tags: ['mobile-only'],
}

export const OpenRewrittenPhone: Story = {
  name: 'the bottom sheet warns that the title was rewritten after the suggestion.',
  args: {
    belowTitle: phoneSlug,
    title: 'Sync memos',
    proposal: { ...proposal, open: true, presentation: 'sheet' },
  },
  tags: ['mobile-only'],
}
