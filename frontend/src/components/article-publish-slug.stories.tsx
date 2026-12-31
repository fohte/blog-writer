import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticlePublishSlug } from '#components/article-publish-slug'

const meta = {
  component: ArticlePublishSlug,
  decorators: [
    (Story) => (
      <div
        className="grid min-w-0 gap-x-4"
        style={{ gridTemplateColumns: 'max-content minmax(0, 1fr)' }}
      >
        <Story />
      </div>
    ),
  ],
  args: {
    editing: false,
    frontmatter: 'title: "Sample article"\ndate: "2031-04-07"',
    onEditingChange: () => {},
    onSlugChange: () => true,
    pathTemplate: 'posts/{slug}.md',
    slug: 'sample-post',
  },
} satisfies Meta<typeof ArticlePublishSlug>

export default meta
type Story = StoryObj<typeof meta>

export const Confirmed: Story = {
  name: 'the saved slug can be changed',
}

export const Published: Story = {
  name: 'the published slug is shown without a change action',
  args: { published: true },
}

export const Editing: Story = {
  name: 'the saved slug is being edited',
  args: { editing: true },
}

export const Unset: Story = {
  name: 'the empty slug stays ready for its first value',
  args: { editing: true, slug: '' },
}

export const InvalidSavedSlug: Story = {
  name: 'the saved slug contains unsupported characters',
  args: { slug: 'sample post' },
}

export const InvalidDraft: Story = {
  name: 'the edited slug contains unsupported characters',
  args: { editing: true, slug: 'sample post' },
}

export const LongSlug: Story = {
  name: 'the long saved slug wraps before the change action',
  args: {
    slug: 'a-long-example-slug-with-enough-segments-to-wrap-on-a-phone-screen',
  },
}
