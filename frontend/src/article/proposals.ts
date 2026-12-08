import { Result } from 'neverthrow'
import * as Y from 'yjs'

import { getBody } from '#article/body'
import type { TextSuggestion } from '#editor/suggestion-layer'

type ProposalStatus = 'pending' | 'accepted' | 'rejected'

export type UnapplicableProposal = {
  id: string
  note: string
}

type StoredProposal = {
  from: Y.RelativePosition
  to: Y.RelativePosition
  original: string
  replacement: string
  note: string
  status: ProposalStatus
  createdAt: string
}

function getProposalsMap(doc: Y.Doc): Y.Map<Y.Map<unknown>> {
  return doc.getMap('proposals')
}

export function observeProposals(doc: Y.Doc, listener: () => void): () => void {
  const proposals = getProposalsMap(doc)
  const body = getBody(doc)
  proposals.observeDeep(listener)
  body.observe(listener)
  return () => {
    proposals.unobserveDeep(listener)
    body.unobserve(listener)
  }
}

export function clearProposals(doc: Y.Doc): void {
  getProposalsMap(doc).clear()
}

function readProposal(
  id: string,
  data: Y.Map<unknown>,
): StoredProposal | undefined {
  const from = data.get('from')
  const to = data.get('to')
  const original = data.get('original')
  const replacement = data.get('replacement')
  const note = data.get('note')
  const status = data.get('status')
  const createdAt = data.get('createdAt')
  if (
    typeof from !== 'object' ||
    from === null ||
    typeof to !== 'object' ||
    to === null ||
    typeof original !== 'string' ||
    typeof replacement !== 'string' ||
    typeof note !== 'string' ||
    !isProposalStatus(status) ||
    typeof createdAt !== 'string' ||
    id.length === 0
  )
    return undefined

  const relativePositions = Result.fromThrowable(() => ({
    from: Y.createRelativePositionFromJSON(from),
    to: Y.createRelativePositionFromJSON(to),
  }))()
  if (relativePositions.isErr()) return undefined

  return {
    ...relativePositions.value,
    original,
    replacement,
    note,
    status,
    createdAt,
  }
}

function isProposalStatus(value: unknown): value is ProposalStatus {
  return value === 'pending' || value === 'accepted' || value === 'rejected'
}

function resolveProposalRange(
  doc: Y.Doc,
  proposal: StoredProposal,
): { from: number; to: number } | undefined {
  const body = getBody(doc)
  const from = Y.createAbsolutePositionFromRelativePosition(proposal.from, doc)
  const to = Y.createAbsolutePositionFromRelativePosition(proposal.to, doc)
  if (!from || !to || from.type !== body || to.type !== body) return undefined
  if (to.index < from.index) {
    if (proposal.original !== '') return undefined
    return { from: to.index, to: to.index }
  }
  return { from: from.index, to: to.index }
}

function inspectProposal(
  doc: Y.Doc,
  id: string,
  data: Y.Map<unknown>,
  markdown: string,
):
  | { kind: 'applicable'; suggestion: TextSuggestion }
  | { kind: 'unapplicable'; proposal: UnapplicableProposal }
  | { kind: 'hidden' } {
  const proposal = readProposal(id, data)
  if (data.get('status') !== 'pending') return { kind: 'hidden' }
  if (!proposal) {
    return {
      kind: 'unapplicable',
      proposal: { id, note: asString(data.get('note')) },
    }
  }
  const range = resolveProposalRange(doc, proposal)
  if (!range) {
    return {
      kind: 'unapplicable',
      proposal: { id, note: proposal.note },
    }
  }
  return inspectResolvedProposal(proposal, id, range, markdown)
}

function inspectResolvedProposal(
  proposal: StoredProposal,
  id: string,
  range: { from: number; to: number },
  markdown: string,
):
  | { kind: 'applicable'; suggestion: TextSuggestion }
  | { kind: 'unapplicable'; proposal: UnapplicableProposal } {
  const current = markdown.slice(range.from, range.to)
  const restoredRange =
    proposal.original.length > 0 &&
    current !== proposal.original &&
    markdown.startsWith(proposal.original, range.from)
      ? { from: range.from, to: range.from + proposal.original.length }
      : undefined
  const applicableRange = current === proposal.original ? range : restoredRange
  if (!applicableRange) {
    return {
      kind: 'unapplicable',
      proposal: { id, note: proposal.note },
    }
  }
  return {
    kind: 'applicable',
    suggestion: {
      id,
      ...applicableRange,
      replacement: proposal.replacement,
      note: proposal.note,
    },
  }
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

export function listPendingProposalSuggestions(doc: Y.Doc): TextSuggestion[] {
  const proposals = getProposalsMap(doc)
  const markdown = getBody(doc).toJSON()
  return [...proposals.entries()]
    .map(([id, data]) => inspectProposal(doc, id, data, markdown))
    .flatMap((result) =>
      result.kind === 'applicable' ? [result.suggestion] : [],
    )
    .sort(
      (left, right) =>
        left.from - right.from ||
        left.to - right.to ||
        left.id.localeCompare(right.id),
    )
}

export function listUnapplicableProposals(doc: Y.Doc): UnapplicableProposal[] {
  const proposals = getProposalsMap(doc)
  const markdown = getBody(doc).toJSON()
  return [...proposals.entries()]
    .map(([id, data]) => inspectProposal(doc, id, data, markdown))
    .flatMap((result) =>
      result.kind === 'unapplicable' ? [result.proposal] : [],
    )
}

export function setProposalStatus(
  doc: Y.Doc,
  id: string,
  status: Exclude<ProposalStatus, 'pending'>,
): void {
  getProposalsMap(doc).get(id)?.set('status', status)
}
