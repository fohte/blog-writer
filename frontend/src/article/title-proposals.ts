import * as Y from 'yjs'

import {
  clearProposalMap,
  type MetadataProposalRecord,
  observeProposalMap,
  readPendingProposals,
  settlePendingProposal,
} from '#article/proposal-records'

export type TitleProposal = MetadataProposalRecord

export function observeTitleProposals(
  doc: Y.Doc,
  listener: () => void,
): () => void {
  return observeProposalMap(doc, 'titleProposals', listener)
}

export function clearTitleProposals(doc: Y.Doc): void {
  clearProposalMap(doc, 'titleProposals')
}

/** A suggestion for the title the article already has offers nothing to accept. */
export function withoutCurrentTitle(
  proposals: readonly TitleProposal[],
  title: string,
): TitleProposal[] {
  return proposals.filter(({ replacement }) => replacement !== title)
}

/** Newest first. */
export function listPendingTitleProposals(doc: Y.Doc): TitleProposal[] {
  return readPendingProposals(doc, 'titleProposals').map(
    ({ proposal }) => proposal,
  )
}

/** Accepting one title makes every other pending title suggestion obsolete. */
export function settleTitleProposal(
  doc: Y.Doc,
  id: string,
  status: 'accepted' | 'rejected',
): void {
  settlePendingProposal(doc, 'titleProposals', id, status)
}
