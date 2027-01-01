import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@fohte/ui/select'
import type { RefObject } from 'react'

import { ArticlePublishFrontmatter } from '#components/article-publish-frontmatter'
import { ArticlePublishSlug } from '#components/article-publish-slug'
import type { ExportDestination } from '#lib/article-export-api'

type Props = {
  destinations: ExportDestination[]
  selectedDestination?: ExportDestination | undefined
  selectedDestinationId?: string | undefined
  destinationSelectorOpen: boolean
  destinationUnavailable: boolean
  articleIsPublished: boolean
  actionBusy: boolean
  publishedSlug: boolean
  slug: string
  slugEditing: boolean
  targetFrontmatter: string
  frontmatter: string
  templateFrontmatter?: string | undefined
  lockedDateLine?: string | undefined
  dateUnavailable: boolean
  onDestinationChange: (destinationId: string) => void
  onDestinationSelectorOpenChange: (open: boolean) => void
  onRestoreDestinationFocus: () => void
  destinationChangeButtonRef?: RefObject<HTMLButtonElement | null> | undefined
  onSlugEditingChange: (editing: boolean) => void
  onSlugChange: (slug: string | undefined) => boolean
  onFrontmatterChange: (frontmatter: string) => void
}

export function ArticlePublishDestinationDetails({
  destinations,
  selectedDestination,
  selectedDestinationId,
  destinationSelectorOpen,
  destinationUnavailable,
  articleIsPublished,
  actionBusy,
  publishedSlug,
  slug,
  slugEditing,
  targetFrontmatter,
  frontmatter,
  templateFrontmatter,
  lockedDateLine,
  dateUnavailable,
  onDestinationChange,
  onDestinationSelectorOpenChange,
  onRestoreDestinationFocus,
  destinationChangeButtonRef,
  onSlugEditingChange,
  onSlugChange,
  onFrontmatterChange,
}: Props) {
  return (
    <dl
      className="grid min-w-0 gap-x-4 gap-y-2 text-xs leading-relaxed text-muted-foreground-strong md:gap-x-4"
      style={{ gridTemplateColumns: 'max-content minmax(0, 1fr)' }}
    >
      <dt className="pt-1">公開先</dt>
      <dd className="min-w-0 font-mono text-foreground">
        {selectedDestination !== undefined && !destinationSelectorOpen ? (
          <div className="flex min-h-7 min-w-0 items-center gap-3">
            <span className="min-w-0 wrap-anywhere">
              {selectedDestination.repository} ·{' '}
              {selectedDestination.base_branch}
            </span>
            {articleIsPublished ? null : (
              <button
                className="shrink-0 cursor-pointer whitespace-nowrap text-xs text-muted-foreground-strong underline underline-offset-4 disabled:cursor-not-allowed"
                disabled={actionBusy}
                onClick={() => {
                  onDestinationSelectorOpenChange(true)
                }}
                ref={destinationChangeButtonRef}
                type="button"
              >
                変更
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            <Select
              disabled={actionBusy || destinations.length === 0}
              onOpenChange={(open) => {
                if (!open && selectedDestinationId !== undefined) {
                  onRestoreDestinationFocus()
                }
                onDestinationSelectorOpenChange(open)
              }}
              onValueChange={(value) => {
                if (value === null) return
                onRestoreDestinationFocus()
                onDestinationSelectorOpenChange(false)
                onDestinationChange(value)
              }}
              open={destinationSelectorOpen}
              value={selectedDestinationId ?? null}
            >
              <SelectTrigger aria-label="公開先" className="h-8 w-fit min-w-48">
                <SelectValue placeholder="公開先を選択" />
              </SelectTrigger>
              <SelectContent>
                {destinations.map(({ id }) => (
                  <SelectItem key={id} value={id}>
                    {id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {destinationUnavailable ? (
              <p className="text-xs text-foreground" role="status">
                保存済みの公開先は利用できません。公開先を選び直してください。
              </p>
            ) : null}
          </div>
        )}
      </dd>

      <ArticlePublishSlug
        disabled={actionBusy}
        editing={slugEditing && !publishedSlug}
        frontmatter={targetFrontmatter}
        published={publishedSlug}
        onEditingChange={onSlugEditingChange}
        onSlugChange={onSlugChange}
        pathTemplate={selectedDestination?.path_template ?? ''}
        slug={slug}
      />

      <ArticlePublishFrontmatter
        dateUnavailable={dateUnavailable}
        disabled={actionBusy}
        frontmatter={frontmatter}
        lockedDateLine={lockedDateLine}
        onChange={onFrontmatterChange}
        templateFrontmatter={templateFrontmatter}
      />
    </dl>
  )
}
