import * as Y from 'yjs'

import { getPremise, setPremise } from '#article/premise'
import type { PremiseField } from '#article/types'

export type PremiseProposal = {
  id: string
  field: PremiseField
  /** The field value when the proposal was made, empty when the field was. */
  original: string
  replacement: string
  note: string
  createdAt: string
}

type PendingEntry = { data: Y.Map<unknown>; proposal: PremiseProposal }

// Each entry also holds `status`, and `field` may be `title`, which is not a premise field.
function getFieldProposalsMap(doc: Y.Doc): Y.Map<unknown> {
  return doc.getMap('fieldProposals')
}

function isPremiseField(value: unknown): value is PremiseField {
  return value === 'audience' || value === 'purpose' || value === 'claim'
}

// A bare `instanceof` narrows to `Y.Map<any>`.
function isMap(value: unknown): value is Y.Map<unknown> {
  return value instanceof Y.Map
}

function readPending(id: string, data: unknown): PendingEntry[] {
  if (id.length === 0 || !isMap(data)) return []
  const field = data.get('field')
  const original = data.get('original')
  const replacement = data.get('replacement')
  const note = data.get('note')
  const createdAt = data.get('createdAt')
  if (
    data.get('status') !== 'pending' ||
    !isPremiseField(field) ||
    typeof original !== 'string' ||
    typeof replacement !== 'string' ||
    typeof note !== 'string' ||
    typeof createdAt !== 'string' ||
    Number.isNaN(Date.parse(createdAt))
  )
    return []
  return [
    {
      data,
      proposal: { id, field, original, replacement, note, createdAt },
    },
  ]
}

function listPendingEntries(doc: Y.Doc): PendingEntry[] {
  return [...getFieldProposalsMap(doc).entries()].flatMap(([id, data]) =>
    readPending(id, data),
  )
}

/** Pending proposals that would still change their field, newest first. */
export function listPremiseProposals(doc: Y.Doc): PremiseProposal[] {
  const premise = getPremise(doc)
  return listPendingEntries(doc)
    .map(({ proposal }) => proposal)
    .filter(({ field, replacement }) => replacement !== (premise[field] ?? ''))
    .sort(
      (left, right) =>
        Date.parse(right.createdAt) - Date.parse(left.createdAt) ||
        left.id.localeCompare(right.id),
    )
}

/** Also fires on premise changes, since they decide which proposals are listed. */
export function observeFieldProposals(
  doc: Y.Doc,
  listener: () => void,
): () => void {
  const proposals = getFieldProposalsMap(doc)
  const premise = doc.getMap('premise')
  proposals.observeDeep(listener)
  premise.observe(listener)
  return () => {
    proposals.unobserveDeep(listener)
    premise.unobserve(listener)
  }
}

export function rejectPremiseProposals(doc: Y.Doc, field: PremiseField): void {
  doc.transact(() => {
    for (const { data, proposal } of listPendingEntries(doc)) {
      if (proposal.field === field) data.set('status', 'rejected')
    }
  })
}

export function acceptPremiseProposal(doc: Y.Doc, id: string): void {
  const entry = listPendingEntries(doc).find(
    ({ proposal }) => proposal.id === id,
  )
  if (!entry) return
  const { field, replacement } = entry.proposal
  doc.transact(() => {
    setPremise(doc, field, replacement.length > 0 ? replacement : null)
    entry.data.set('status', 'accepted')
    rejectPremiseProposals(doc, field)
  })
}

export function rejectPremiseProposal(doc: Y.Doc, id: string): void {
  listPendingEntries(doc)
    .find(({ proposal }) => proposal.id === id)
    ?.data.set('status', 'rejected')
}

export function clearFieldProposals(doc: Y.Doc): void {
  getFieldProposalsMap(doc).clear()
}
