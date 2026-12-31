import * as Y from 'yjs'

import {
  clearProposalMap,
  type MetadataProposalRecord,
  observeProposalMap,
  readPendingProposals,
  settlePendingProposal,
} from '#article/proposal-records'

export type SlugProposal = MetadataProposalRecord

export function observeSlugProposals(
  doc: Y.Doc,
  listener: () => void,
): () => void {
  return observeProposalMap(doc, 'slugProposals', listener)
}

export function clearSlugProposals(doc: Y.Doc): void {
  clearProposalMap(doc, 'slugProposals')
}

export function listPendingSlugProposals(doc: Y.Doc): SlugProposal[] {
  return readPendingProposals(doc, 'slugProposals').map(
    ({ proposal }) => proposal,
  )
}

export function withoutCurrentSlug(
  proposals: readonly SlugProposal[],
  slug: string | undefined,
): SlugProposal[] {
  return proposals.filter(({ replacement }) => replacement !== (slug ?? ''))
}

export function settleSlugProposal(
  doc: Y.Doc,
  id: string,
  status: 'accepted' | 'rejected',
): void {
  settlePendingProposal(doc, 'slugProposals', id, status)
}
