import type { Meta, StoryObj } from '@storybook/react-vite'

import type { ArticleMetadataProposalView } from '#components/article-proposal-types'
import { ArticleSlug } from '#components/article-slug'

const slugProposal: ArticleMetadataProposalView = {
  id: 'slug-proposal',
  slug: { original: 'sync-notes', replacement: 'small-sync-server' },
  note: 'The slug can be shorter and clearer.',
  open: false,
  presentation: 'inline',
  target: 'slug を置き換え',
  onOpen: () => {},
  onAccept: () => {},
  onReject: () => {},
}

const meta = {
  title: 'Editor/ArticleSlug',
  component: ArticleSlug,
  args: {
    onSlugChange: () => true,
    slug: 'field-notes',
  },
  decorators: [
    (Story) => (
      <div className="px-12 py-8">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ArticleSlug>

export default meta
type Story = StoryObj<typeof meta>

export const Configured: Story = {
  name: 'the editor shows the saved slug directly under the title.',
  tags: ['desktop-only'],
}

export const Published: Story = {
  name: 'the desktop editor shows that the article slug is published and locked.',
  args: { published: true },
  tags: ['desktop-only'],
}

export const PublishedPhone: Story = {
  name: 'the phone editor shows the published slug without an edit action.',
  args: { mobile: true, published: true },
  tags: ['mobile-only'],
}

export const Publishing: Story = {
  name: 'the desktop editor locks the slug while publication is running.',
  args: { published: true, publicationStatus: 'running' },
  tags: ['desktop-only'],
}

export const PublishingPhone: Story = {
  name: 'the phone editor shows a locked slug while publication is running.',
  args: { mobile: true, published: true, publicationStatus: 'running' },
  tags: ['mobile-only'],
}

export const Unset: Story = {
  name: 'the unset slug invites the writer to enter a value.',
  args: { slug: undefined },
  tags: ['desktop-only'],
}

export const Editing: Story = {
  name: 'the desktop edit field shows the saved slug and keyboard hints.',
  args: { defaultEditing: true },
  tags: ['desktop-only'],
}

export const Invalid: Story = {
  name: 'the desktop edit field explains which characters the slug accepts.',
  args: { defaultEditing: true, slug: 'field notes' },
  tags: ['desktop-only'],
}

export const Phone: Story = {
  name: 'the phone layout gives the slug row a touch sized target.',
  args: { mobile: true },
  tags: ['mobile-only'],
}

export const PhoneEditing: Story = {
  name: 'the phone edit field places its label above the input.',
  args: { defaultEditing: true, mobile: true },
  tags: ['mobile-only'],
}

export const PhoneInvalid: Story = {
  name: 'the phone edit field keeps the validation reason below the input.',
  args: { defaultEditing: true, mobile: true, slug: 'field notes' },
  tags: ['mobile-only'],
}

export const Suggested: Story = {
  name: 'the desktop slug row keeps a marker beside the saved value.',
  args: { markerProposal: slugProposal, proposal: slugProposal },
  tags: ['desktop-only'],
}

export const SuggestedUnset: Story = {
  name: 'the unset slug keeps its normal underline beside a suggestion marker.',
  args: {
    markerProposal: {
      ...slugProposal,
      slug: { original: '', replacement: 'small-sync-server' },
    },
    proposal: {
      ...slugProposal,
      slug: { original: '', replacement: 'small-sync-server' },
    },
    slug: undefined,
  },
  tags: ['desktop-only'],
}

export const SuggestedPhone: Story = {
  name: 'the phone slug row gives its suggestion marker a touch sized target.',
  args: {
    markerProposal: { ...slugProposal, presentation: 'sheet' },
    mobile: true,
    proposal: { ...slugProposal, presentation: 'sheet' },
  },
  tags: ['mobile-only'],
}

export const OpenSuggestion: Story = {
  name: 'the desktop slug proposal replaces the value with its difference.',
  args: {
    proposal: { ...slugProposal, open: true },
    slug: 'earlier-slug',
  },
  tags: ['desktop-only'],
}

export const OpenSuggestionPhone: Story = {
  name: 'the phone slug proposal keeps its actions in the bottom sheet.',
  args: {
    mobile: true,
    proposal: {
      ...slugProposal,
      open: true,
      presentation: 'sheet',
      navigation: {
        current: 2,
        total: 3,
        onNext: () => {},
        onPrevious: () => {},
      },
    },
    slug: 'earlier-slug',
  },
  tags: ['mobile-only'],
}

export const OpenPair: Story = {
  name: 'the paired proposal shows the slug difference without a second action bar.',
  args: {
    proposal: {
      ...slugProposal,
      title: { original: 'Sync notes', replacement: 'A small sync server' },
      open: true,
    },
    slug: 'earlier-slug',
  },
  tags: ['desktop-only'],
}
