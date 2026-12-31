import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticlePublishFrontmatter } from '#components/article-publish-frontmatter'

const meta = {
  component: ArticlePublishFrontmatter,
  decorators: [
    (Story) => (
      <dl
        className="grid gap-x-4 gap-y-1.5"
        style={{ gridTemplateColumns: 'max-content minmax(0, 1fr)' }}
      >
        <Story />
      </dl>
    ),
  ],
  args: {
    dateUnavailable: false,
    frontmatter: 'title: {{ title }}\ndate: {{ date }}',
    onChange: () => {},
  },
} satisfies Meta<typeof ArticlePublishFrontmatter>

export default meta
type Story = StoryObj<typeof meta>

export const Template: Story = {
  name: 'the frontmatter explains its title and date markers',
}

export const Published: Story = {
  name: 'the first publication date stays locked while editing frontmatter',
  args: {
    frontmatter: 'title: {{ title }}\ndate: 2031-01-02T14:05:00+09:00',
    lockedDateLine: 'date: 2031-01-02T14:05:00+09:00',
  },
}

export const InvalidDate: Story = {
  name: 'the frontmatter explains the required date for a dated path',
  args: {
    dateUnavailable: true,
    frontmatter: 'title: {{ title }}\ndate: invalid',
    templateFrontmatter: 'title: {{ title }}\ndate: invalid',
  },
}
