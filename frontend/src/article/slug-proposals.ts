import * as Y from 'yjs'

export type SlugProposal = {
  id: string
  original: string
  replacement: string
  note: string
}

type PendingSlugProposal = {
  proposal: SlugProposal
  createdAt: number
  data: Y.Map<unknown>
}

function getSlugProposalsMap(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap('slugProposals')
}

export function observeSlugProposals(
  doc: Y.Doc,
  listener: () => void,
): () => void {
  const proposals = getSlugProposalsMap(doc)
  proposals.observeDeep(listener)
  return () => {
    proposals.unobserveDeep(listener)
  }
}

export function clearSlugProposals(doc: Y.Doc): void {
  getSlugProposalsMap(doc).clear()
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

function readPendingProposals(doc: Y.Doc): PendingSlugProposal[] {
  return [...getSlugProposalsMap(doc).entries()]
    .flatMap(([id, data]) => readPendingProposal(id, data) ?? [])
    .sort(
      (left, right) =>
        right.createdAt - left.createdAt ||
        right.proposal.id.localeCompare(left.proposal.id),
    )
}

export function listPendingSlugProposals(doc: Y.Doc): SlugProposal[] {
  return readPendingProposals(doc).map(({ proposal }) => proposal)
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
