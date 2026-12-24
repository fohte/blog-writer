import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'

import {
  acceptTitleProposal,
  listPendingTitleProposals,
  rejectTitleProposal,
} from '#article/title-proposals'

const stored = {
  original: 'Old title',
  replacement: 'New title',
  note: 'A reason.',
  status: 'pending',
  createdAt: '2026-12-01T00:00:00.000Z',
}

function writeTitleProposals(
  entries: Record<string, Record<string, unknown>>,
): Y.Doc {
  const doc = new Y.Doc()
  const map = doc.getMap('titleProposals')
  for (const [id, fields] of Object.entries(entries)) {
    map.set(id, new Y.Map(Object.entries(fields)))
  }
  return doc
}

function readStatuses(doc: Y.Doc): unknown {
  return Object.fromEntries(
    [...doc.getMap<Y.Map<unknown>>('titleProposals')].map(([id, data]) => [
      id,
      data.get('status'),
    ]),
  )
}

const threeProposals = {
  older: stored,
  newer: { ...stored, createdAt: '2026-12-02T09:00:00+09:00' },
  settled: { ...stored, status: 'rejected' },
}

describe('title proposals', () => {
  it('lists the well-formed pending suggestions newest first', () => {
    const doc = writeTitleProposals({
      ...threeProposals,
      'missing-note': { ...stored, note: undefined },
      'numeric-title': { ...stored, replacement: 1 },
      'unknown-status': { ...stored, status: 'open' },
      'loose-date': { ...stored, createdAt: 'December 1, 2026' },
    })
    doc.getMap('titleProposals').set('not-a-map', 'New title')

    expect(listPendingTitleProposals(doc)).toEqual([
      {
        id: 'newer',
        original: 'Old title',
        replacement: 'New title',
        note: 'A reason.',
      },
      {
        id: 'older',
        original: 'Old title',
        replacement: 'New title',
        note: 'A reason.',
      },
    ])
  })

  it.each([
    {
      name: 'accepting one rejects the other pending suggestions',
      decide: acceptTitleProposal,
      expected: { older: 'accepted', newer: 'rejected', settled: 'rejected' },
    },
    {
      name: 'rejecting one leaves the others pending',
      decide: rejectTitleProposal,
      expected: { older: 'rejected', newer: 'pending', settled: 'rejected' },
    },
  ])('$name', ({ decide, expected }) => {
    const doc = writeTitleProposals(threeProposals)

    decide(doc, 'older')

    expect(readStatuses(doc)).toEqual(expected)
  })
})
