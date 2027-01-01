import type { Meta, StoryObj } from '@storybook/react-vite'

import { ArticlePublishDestinationDetails } from '#components/article-publish-destination-details'
import type { ExportDestination } from '#lib/article-export-api'

const destinations: ExportDestination[] = [
  {
    id: 'sample-site',
    repository: 'example/blog',
    base_branch: 'main',
    path_template: 'posts/{slug}.md',
    article_url_template: null,
    format: 'markdown',
    frontmatter_template: 'title: {{ title }}\ndate: {{ date }}',
    frontmatter_fields: [],
  },
]

const meta = {
  component: ArticlePublishDestinationDetails,
  args: {
    destinations,
    selectedDestination: destinations[0],
    selectedDestinationId: 'sample-site',
    destinationSelectorOpen: false,
    destinationUnavailable: false,
    articleIsPublished: false,
    actionBusy: false,
    publishedSlug: false,
    slug: 'sample-entry',
    slugEditing: false,
    targetFrontmatter: 'title: "Sample entry"\ndate: 2032-04-09',
    frontmatter: 'title: {{ title }}\ndate: {{ date }}',
    templateFrontmatter: 'title: {{ title }}\ndate: {{ date }}',
    dateUnavailable: false,
    onDestinationChange: () => undefined,
    onDestinationSelectorOpenChange: () => undefined,
    onRestoreDestinationFocus: () => undefined,
    onSlugEditingChange: () => undefined,
    onSlugChange: () => true,
    onFrontmatterChange: () => undefined,
  },
} satisfies Meta<typeof ArticlePublishDestinationDetails>

export default meta
type Story = StoryObj<typeof meta>

export const Selected: Story = {
  name: 'the destination, slug, and frontmatter are ready to publish.',
}

export const DestinationPickerOpen: Story = {
  name: 'the publishing destination list is open.',
  args: { destinationSelectorOpen: true },
}

export const PublishedArticle: Story = {
  name: 'the published article keeps its destination and slug fixed.',
  args: {
    articleIsPublished: true,
    publishedSlug: true,
    slugEditing: false,
  },
}
