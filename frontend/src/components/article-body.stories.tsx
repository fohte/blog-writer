import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticleBody } from '#components/article-body'

const meta = {
  title: 'Editor/ArticleBody',
  component: ArticleBody,
  args: {
    title: 'A useful article',
    slug: 'field-notes',
    onSlugChange: () => true,
    loading: false,
    empty: false,
    children: <p>Write the article here.</p>,
    onTitleChange: () => {},
    onWriteMemo: () => {},
  },
} satisfies Meta<typeof ArticleBody>

export default meta
type Story = StoryObj<typeof meta>

export const Default: Story = {
  name: 'the body shows the title field above the editor.',
  tags: ['desktop-only'],
}

export const Loading: Story = {
  name: 'the body shows gray placeholder lines while the article opens.',
  args: { loading: true, children: undefined },
  tags: ['desktop-only'],
}

export const Empty: Story = {
  name: 'the empty body invites the writer to write a memo.',
  args: { empty: true, title: '' },
  tags: ['desktop-only'],
}

export const Phone: Story = {
  name: 'the phone body gives the slug row a touch sized target.',
  args: { mobile: true },
  tags: ['mobile-only'],
}
