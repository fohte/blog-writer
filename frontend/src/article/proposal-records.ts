import * as Y from 'yjs'

export type MetadataProposalRecord = {
  id: string
  original: string
  replacement: string
  note: string
}

type PendingMetadataProposal = {
  proposal: MetadataProposalRecord
  createdAt: number
  data: Y.Map<unknown>
}

export function observeProposalMap(
  doc: Y.Doc,
  mapName: string,
  listener: () => void,
): () => void {
  const proposals = doc.getMap(mapName)
  proposals.observeDeep(listener)
  return () => {
    proposals.unobserveDeep(listener)
  }
}

export function clearProposalMap(doc: Y.Doc, mapName: string): void {
  doc.getMap(mapName).clear()
}

function readPendingProposal(
  id: string,
  data: unknown,
): PendingMetadataProposal | undefined {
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

export function readPendingProposals(
  doc: Y.Doc,
  mapName: string,
): PendingMetadataProposal[] {
  return [...doc.getMap(mapName).entries()]
    .flatMap(([id, data]) => readPendingProposal(id, data) ?? [])
    .sort(
      (left, right) =>
        right.createdAt - left.createdAt ||
        right.proposal.id.localeCompare(left.proposal.id),
    )
}

export function settlePendingProposal(
  doc: Y.Doc,
  mapName: string,
  id: string,
  status: 'accepted' | 'rejected',
): void {
  doc.transact(() => {
    for (const { proposal, data } of readPendingProposals(doc, mapName)) {
      if (status === 'accepted' || proposal.id === id)
        data.set(
          'status',
          proposal.id === id && status === 'accepted' ? 'accepted' : 'rejected',
        )
    }
  })
}
