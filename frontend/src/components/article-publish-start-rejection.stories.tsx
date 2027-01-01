import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticlePublishStartRejectionView } from '#components/article-publish-start-rejection'

const meta = {
  component: ArticlePublishStartRejectionView,
  args: {
    rejection: { kind: 'article_path_exists' },
  },
} satisfies Meta<typeof ArticlePublishStartRejectionView>

export default meta
type Story = StoryObj<typeof meta>

export const ExistingArticlePath: Story = {
  name: 'the publication path is already occupied by another article',
}

export const InvalidRequest: Story = {
  name: 'the article slug or YAML is invalid',
  args: {
    rejection: {
      kind: 'invalid_request',
      message: 'Invalid publication slug, date, article file, or frontmatter',
    },
  },
}
