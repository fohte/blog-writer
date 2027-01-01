import { Button } from '@fohte/ui/button'
import { Kbd } from '@fohte/ui/kbd'
import type { ReactNode } from 'react'

import type { ArticleMetadataProposalView } from '#components/article-proposal-types'
import { ArticleSlug } from '#components/article-slug'
import { ArticleTitle } from '#components/article-title'
import { writeMemoKeyLabel } from '#lib/key-labels'

type ArticleBodyProps = {
  title: string
  slug?: string | undefined
  slugLocked?: boolean | undefined
  publicationStatus?: 'running' | undefined
  mobile?: boolean | undefined
  failureBanner?: ReactNode | undefined
  onSlugChange: (slug: string | undefined) => boolean
  titleProposal?: ArticleMetadataProposalView | undefined
  slugProposal?: ArticleMetadataProposalView | undefined
  slugMarkerProposal?: ArticleMetadataProposalView | undefined
  onNextSuggestion?: (() => boolean) | undefined
  onNextSlugSuggestion?: (() => boolean) | undefined
  loading: boolean
  empty: boolean
  children?: ReactNode
  belowSlug?: ReactNode | undefined
  onTitleChange: (title: string) => void
  onWriteMemo: () => void
}

const skeletonLineWidths = ['w-3/5', 'w-full', 'w-11/12', 'w-4/5', 'w-2/3']

export function ArticleBody({
  title,
  slug,
  slugLocked = false,
  publicationStatus,
  mobile = false,
  failureBanner,
  onSlugChange,
  titleProposal,
  slugProposal,
  slugMarkerProposal,
  onNextSuggestion,
  onNextSlugSuggestion,
  loading,
  empty,
  children,
  belowSlug,
  onTitleChange,
  onWriteMemo,
}: ArticleBodyProps) {
  return (
    <article
      className={`mx-auto flex w-full max-w-175 flex-col gap-4 ${mobile ? 'px-4' : ''}`}
    >
      {failureBanner}
      <div className="flex flex-col">
        <ArticleTitle
          belowTitle={
            <ArticleSlug
              mobile={mobile}
              locked={slugLocked}
              publicationStatus={publicationStatus}
              onSlugChange={onSlugChange}
              onNextSuggestion={onNextSlugSuggestion}
              proposal={slugProposal}
              markerProposal={slugMarkerProposal}
              slug={slug}
            />
          }
          mobile={mobile}
          onTitleChange={onTitleChange}
          onNextSuggestion={onNextSuggestion}
          proposal={titleProposal}
          title={title}
        />
        {belowSlug}
      </div>
      {loading ? (
        <div aria-busy="true" className="flex flex-col gap-3" role="status">
          <span className="sr-only">記事を開いています</span>
          {skeletonLineWidths.map((width) => (
            <span
              aria-hidden="true"
              className={`block h-4 bg-muted ${width}`}
              key={width}
            />
          ))}
        </div>
      ) : null}
      {empty ? (
        <div className="flex flex-col gap-2.5">
          <p className="text-sm leading-relaxed text-muted-foreground-strong">
            まずはメモに思いつくことを書き出すか、そのまま本文を書き始めます。
          </p>
          <Button
            className="self-start"
            onClick={onWriteMemo}
            size="sm"
            type="button"
            variant="outline"
          >
            メモを書く <Kbd className="max-md:hidden">{writeMemoKeyLabel}</Kbd>
          </Button>
        </div>
      ) : null}
      {children}
    </article>
  )
}
