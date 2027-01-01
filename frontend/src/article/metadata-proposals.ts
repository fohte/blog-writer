import * as Y from 'yjs'

import {
  listPendingSlugProposals,
  type SlugProposal,
  withoutCurrentSlug,
} from '#article/slug-proposals'
import {
  listPendingTitleProposals,
  type TitleProposal,
  withoutCurrentTitle,
} from '#article/title-proposals'

export type ArticleMetadataProposal = {
  id: string
  note: string
  title?: TitleProposal
  slug?: SlugProposal
}

export function listPendingArticleMetadataProposals(
  doc: Y.Doc,
  title: string,
  slug: string | undefined,
  slugLocked = false,
): ArticleMetadataProposal[] {
  const titleProposals = withoutCurrentTitle(
    listPendingTitleProposals(doc),
    title,
  )
  const slugProposals = slugLocked
    ? []
    : withoutCurrentSlug(listPendingSlugProposals(doc), slug)
  const slugsById = new Map(
    slugProposals.map((proposal) => [proposal.id, proposal]),
  )
  const titleIds = new Set(titleProposals.map(({ id }) => id))

  return [
    ...titleProposals.map((proposal) => {
      const slugProposal = slugsById.get(proposal.id)
      return {
        id: proposal.id,
        note: proposal.note,
        title: proposal,
        ...(!slugLocked && slugProposal ? { slug: slugProposal } : {}),
      }
    }),
    ...slugProposals
      .filter(({ id }) => !titleIds.has(id))
      .map((proposal) => ({
        id: proposal.id,
        note: proposal.note,
        slug: proposal,
      })),
  ]
}
