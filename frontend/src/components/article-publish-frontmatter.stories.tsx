import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticlePublishFrontmatter } from '#components/article-publish-frontmatter'

const meta = {
  component: ArticlePublishFrontmatter,
  args: {
    frontmatter: 'title: {{ title }}\ndate: {{ date }}',
    templateFrontmatter: 'title: {{ title }}\ndate: {{ date }}',
    onChange: () => {},
  },
  render: (args) => (
    <div className="mx-auto w-full max-w-175 p-4">
      <ArticlePublishFrontmatter {...args} />
    </div>
  ),
} satisfies Meta<typeof ArticlePublishFrontmatter>

export default meta
type Story = StoryObj<typeof meta>

export const Editable: Story = {
  name: 'テンプレートの YAML を編集できます',
}

export const PublishedDateLocked: Story = {
  name: '公開日時を固定して YAML を編集できます',
  args: {
    frontmatter: 'title: Sample article\ndate: 2032-04-09',
    lockedDateLine: 'date: 2032-04-09',
    templateFrontmatter: 'title: {{ title }}\ndate: {{ date }}',
  },
}
