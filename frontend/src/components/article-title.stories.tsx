import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticleSlug } from '#components/article-slug'
import { ArticleTitle } from '#components/article-title'

const desktopSlug = <ArticleSlug onSlugChange={() => true} slug="field-notes" />
const phoneSlug = (
  <ArticleSlug mobile onSlugChange={() => true} slug="field-notes" />
)

const proposal = {
  id: 'title-proposal',
  title: {
    original: 'Sync notes',
    replacement: 'Building a small sync server without conflict dialogs',
  },
  note: 'The title does not say what the article argues.',
  target: 'タイトルを置き換え',
  open: false,
  presentation: 'inline' as const,
  onOpen: () => {},
  onAccept: () => {},
  onReject: () => {},
}

const pairedProposal = {
  ...proposal,
  slug: { original: 'sync-notes', replacement: 'small-sync-server' },
  target: 'タイトルと slug',
  selection: {
    title: true,
    slug: true,
    onTitleChange: () => {},
    onSlugChange: () => {},
  },
  acceptLabel: '両方を採用',
  tabAcceptEnabled: true,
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
  args: {
    title: '',
    proposal: {
      ...proposal,
      title: { ...proposal.title, original: '' },
      target: 'タイトルを付ける (新規)',
    },
  },
  tags: ['desktop-only'],
}

export const ClosedPhone: Story = {
  name: 'the phone layout puts the suggestion marker above the title.',
  args: {
    mobile: true,
    title: 'A longer title that wraps neatly on a phone screen',
    belowTitle: phoneSlug,
    proposal: { ...proposal, presentation: 'sheet' },
  },
  tags: ['mobile-only'],
}

export const ClosedPair: Story = {
  name: 'the desktop title and slug fields both mark the paired suggestion.',
  args: {
    belowTitle: (
      <ArticleSlug
        onSlugChange={() => true}
        proposal={pairedProposal}
        slug="sync-notes"
      />
    ),
    proposal: pairedProposal,
  },
  tags: ['desktop-only'],
}

export const ClosedPairPhone: Story = {
  name: 'the phone title and slug fields both mark the paired suggestion.',
  args: {
    mobile: true,
    title: 'A longer title that wraps neatly on a phone screen',
    belowTitle: (
      <ArticleSlug
        mobile
        onSlugChange={() => true}
        proposal={{ ...pairedProposal, presentation: 'sheet' }}
        slug="sync-notes"
      />
    ),
    proposal: { ...pairedProposal, presentation: 'sheet' },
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
  args: {
    title: '',
    proposal: {
      ...proposal,
      title: { ...proposal.title, original: '' },
      target: 'タイトルを付ける (新規)',
      open: true,
    },
  },
  tags: ['desktop-only'],
}

export const OpenRewritten: Story = {
  name: 'the open suggestion warns that the title was rewritten after it was made.',
  args: {
    title: 'Sync memos',
    proposal: {
      ...proposal,
      open: true,
      staleOriginal: 'Sync notes',
    },
  },
  tags: ['desktop-only'],
}

export const OpenPhone: Story = {
  name: 'the phone layout puts the title suggestion actions in a bottom sheet.',
  args: {
    mobile: true,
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
    mobile: true,
    belowTitle: phoneSlug,
    title: 'Sync memos',
    proposal: {
      ...proposal,
      open: true,
      presentation: 'sheet',
      staleOriginal: 'Sync notes',
    },
  },
  tags: ['mobile-only'],
}

export const OpenPair: Story = {
  name: 'the paired suggestion shows title and slug with both choices selected.',
  args: {
    belowTitle: (
      <ArticleSlug
        onSlugChange={() => true}
        proposal={{ ...pairedProposal, open: true, navigation }}
        slug="sync-notes"
      />
    ),
    proposal: { ...pairedProposal, open: true, navigation },
  },
  tags: ['desktop-only'],
}

export const OpenPairPhone: Story = {
  name: 'the phone sheet lets the writer choose which metadata to accept.',
  args: {
    mobile: true,
    belowTitle: (
      <ArticleSlug
        mobile
        onSlugChange={() => true}
        proposal={{
          ...pairedProposal,
          open: true,
          presentation: 'sheet',
          navigation,
        }}
        slug="sync-notes"
      />
    ),
    proposal: {
      ...pairedProposal,
      open: true,
      presentation: 'sheet',
      navigation,
    },
  },
  tags: ['mobile-only'],
}

export const OpenPairTitleOnly: Story = {
  name: 'the paired suggestion keeps the slug while only the title is selected.',
  args: {
    belowTitle: (
      <ArticleSlug
        onSlugChange={() => true}
        proposal={{
          ...pairedProposal,
          open: true,
          selection: {
            ...pairedProposal.selection,
            slug: false,
          },
          acceptLabel: 'タイトルだけ採用',
        }}
        slug="sync-notes"
      />
    ),
    proposal: {
      ...pairedProposal,
      open: true,
      selection: {
        ...pairedProposal.selection,
        slug: false,
      },
      acceptLabel: 'タイトルだけ採用',
    },
  },
  tags: ['desktop-only'],
}

export const OpenPairStalePhone: Story = {
  name: 'the phone sheet warns when selected title and slug values changed after the suggestion.',
  args: {
    mobile: true,
    title: 'Sync memos',
    belowTitle: (
      <ArticleSlug
        mobile
        onSlugChange={() => true}
        proposal={{
          ...pairedProposal,
          open: true,
          presentation: 'sheet',
          navigation,
          staleOriginals: { title: 'Sync notes', slug: 'sync-notes' },
          acceptLabel: '今の値を置き換える',
        }}
        slug="updated-sync-notes"
      />
    ),
    proposal: {
      ...pairedProposal,
      open: true,
      presentation: 'sheet',
      navigation,
      staleOriginals: { title: 'Sync notes', slug: 'sync-notes' },
      acceptLabel: '今の値を置き換える',
    },
  },
  tags: ['mobile-only'],
}
