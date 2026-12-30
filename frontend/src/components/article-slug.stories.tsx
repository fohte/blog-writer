import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticleSlug } from '#components/article-slug'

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
