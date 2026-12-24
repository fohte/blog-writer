import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'

import {
  acceptPremiseProposal,
  listPremiseProposals,
  rejectPremiseProposal,
  rejectPremiseProposals,
} from '#article/field-proposals'
import { getPremise, setPremise } from '#article/premise'

function addProposal(
  doc: Y.Doc,
  id: string,
  overrides: Record<string, unknown> = {},
) {
  const entry = new Y.Map<unknown>(
    Object.entries({
      field: 'audience',
      original: 'Gardeners',
      replacement: `Readers from ${id}`,
      note: 'A note.',
      status: 'pending',
      createdAt: '2026-12-01T00:00:00.000Z',
      ...overrides,
    }),
  )
  doc.getMap('fieldProposals').set(id, entry)
}

function createDoc() {
  const doc = new Y.Doc()
  setPremise(doc, 'audience', 'Gardeners')
  return doc
}

function readStatuses(doc: Y.Doc) {
  return Object.fromEntries(
    [...doc.getMap<Y.Map<unknown>>('fieldProposals')].map(([id, entry]) => [
      id,
      entry.get('status'),
    ]),
  )
}

describe('listPremiseProposals', () => {
  it('lists pending premise proposals that would change their field, newest first', () => {
    const doc = createDoc()
    addProposal(doc, 'older')
    addProposal(doc, 'newer', { createdAt: '2026-12-02T00:00:00.000Z' })
    addProposal(doc, 'title', { field: 'title' })
    addProposal(doc, 'decided', { status: 'rejected' })
    addProposal(doc, 'same-as-current', { replacement: 'Gardeners' })
    addProposal(doc, 'empty-into-empty', { field: 'claim', replacement: '' })
    addProposal(doc, 'bad-date', { createdAt: 'yesterday' })
    addProposal(doc, 'bad-note', { note: null })
    doc.getMap('fieldProposals').set('not-a-map', 'pending')

    expect(listPremiseProposals(doc)).toEqual(
      ['newer', 'older'].map((id) => ({
        id,
        field: 'audience',
        original: 'Gardeners',
        replacement: `Readers from ${id}`,
        note: 'A note.',
        createdAt:
          id === 'newer'
            ? '2026-12-02T00:00:00.000Z'
            : '2026-12-01T00:00:00.000Z',
      })),
    )
  })
})

describe('deciding proposals', () => {
  it.each([
    {
      name: 'accepting one rejects the rest of its field',
      decide: (doc: Y.Doc) => {
        acceptPremiseProposal(doc, 'first')
      },
      audience: 'Readers from first',
      statuses: { first: 'accepted', second: 'rejected', other: 'pending' },
    },
    {
      name: 'accepting an empty replacement empties the field',
      decide: (doc: Y.Doc) => {
        acceptPremiseProposal(doc, 'second')
      },
      audience: null,
      statuses: { first: 'rejected', second: 'accepted', other: 'pending' },
    },
    {
      name: 'rejecting one leaves the rest',
      decide: (doc: Y.Doc) => {
        rejectPremiseProposal(doc, 'first')
      },
      audience: 'Gardeners',
      statuses: { first: 'rejected', second: 'pending', other: 'pending' },
    },
    {
      name: 'rejecting a field leaves other fields',
      decide: (doc: Y.Doc) => {
        rejectPremiseProposals(doc, 'audience')
      },
      audience: 'Gardeners',
      statuses: { first: 'rejected', second: 'rejected', other: 'pending' },
    },
  ])('$name', ({ decide, audience, statuses }) => {
    const doc = createDoc()
    addProposal(doc, 'first')
    addProposal(doc, 'second', { replacement: '' })
    addProposal(doc, 'other', { field: 'claim' })

    decide(doc)

    const readResult = () => ({
      audience: getPremise(doc).audience,
      statuses: readStatuses(doc),
    })
    expect(readResult()).toEqual({ audience, statuses })
  })
})
