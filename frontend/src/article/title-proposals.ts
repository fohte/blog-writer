import * as Y from 'yjs'

export type TitleProposal = {
  id: string
  /** The title at the time of the suggestion. */
  original: string
  replacement: string
  note: string
}

function getTitleProposalsMap(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap('titleProposals')
}

export function observeTitleProposals(
  doc: Y.Doc,
  listener: () => void,
): () => void {
  const proposals = getTitleProposalsMap(doc)
  proposals.observeDeep(listener)
  return () => {
    proposals.unobserveDeep(listener)
  }
}

export function clearTitleProposals(doc: Y.Doc): void {
  getTitleProposalsMap(doc).clear()
}

function readPendingProposal(id: string, data: unknown) {
  if (!(data instanceof Y.Map) || data.get('status') !== 'pending')
    return undefined
  const original: unknown = data.get('original')
  const replacement: unknown = data.get('replacement')
  const note: unknown = data.get('note')
  const createdAt: unknown = data.get('createdAt')
  if (
    typeof original !== 'string' ||
    typeof replacement !== 'string' ||
    typeof note !== 'string' ||
    typeof createdAt !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T/u.test(createdAt) ||
    Number.isNaN(Date.parse(createdAt))
  )
    return undefined
  return {
    proposal: { id, original, replacement, note },
    createdAt: Date.parse(createdAt),
    data,
  }
}

function readPendingProposals(doc: Y.Doc) {
  return [...getTitleProposalsMap(doc).entries()]
    .flatMap(([id, data]) => readPendingProposal(id, data) ?? [])
    .sort(
      (left, right) =>
        right.createdAt - left.createdAt ||
        right.proposal.id.localeCompare(left.proposal.id),
    )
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
  return readPendingProposals(doc).map(({ proposal }) => proposal)
}

/** Settles every pending suggestion, because the others were made for the title that is being replaced. */
export function acceptTitleProposal(doc: Y.Doc, id: string): void {
  settleTitleProposal(doc, id, 'accepted')
}

export function settleTitleProposal(
  doc: Y.Doc,
  id: string,
  status: 'accepted' | 'rejected',
): void {
  doc.transact(() => {
    for (const { proposal, data } of readPendingProposals(doc)) {
      if (status === 'accepted' || proposal.id === id)
        data.set(
          'status',
          proposal.id === id && status === 'accepted' ? 'accepted' : 'rejected',
        )
    }
  })
}

export function rejectTitleProposal(doc: Y.Doc, id: string): void {
  settleTitleProposal(doc, id, 'rejected')
}
