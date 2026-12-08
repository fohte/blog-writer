import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'

import {
  getBody,
  listPendingProposalSuggestions,
  listUnapplicableProposals,
  observeProposals,
  setBody,
  setProposalStatus,
} from '#article/index'

function writeProposal(
  doc: Y.Doc,
  input: {
    id: string
    from: number
    to: number
    original: string
    replacement: string
    note: string
  },
): void {
  const body = getBody(doc)
  const proposal = new Y.Map<unknown>()
  proposal.set(
    'from',
    Y.relativePositionToJSON(
      Y.createRelativePositionFromTypeIndex(body, input.from, 1),
    ),
  )
  proposal.set(
    'to',
    Y.relativePositionToJSON(
      Y.createRelativePositionFromTypeIndex(body, input.to, -1),
    ),
  )
  proposal.set('original', input.original)
  proposal.set('replacement', input.replacement)
  proposal.set('note', input.note)
  proposal.set('status', 'pending')
  proposal.set('createdAt', '2026-12-01T00:00:00.000Z')
  doc.getMap<Y.Map<unknown>>('proposals').set(input.id, proposal)
}

describe('stored proposals', () => {
  it('resolves pending proposal ranges against the article body', () => {
    const doc = new Y.Doc()
    setBody(doc, 'A clear sentence.')
    writeProposal(doc, {
      id: 'proposal-a',
      from: 2,
      to: 17,
      original: 'clear sentence.',
      replacement: 'focused sentence.',
      note: 'Keep the central point.',
    })

    const actual = listPendingProposalSuggestions(doc)
    const expected = [
      {
        from: 2,
        id: 'proposal-a',
        note: 'Keep the central point.',
        replacement: 'focused sentence.',
        to: 17,
      },
    ]
    expect(actual).toEqual(expected)
    doc.destroy()
  })

  it('hides a proposal while its original text is changed and restores it when the text returns', () => {
    const doc = new Y.Doc()
    setBody(doc, 'A clear sentence.')
    writeProposal(doc, {
      id: 'proposal-a',
      from: 2,
      to: 17,
      original: 'clear sentence.',
      replacement: 'focused sentence.',
      note: 'Keep the central point.',
    })
    const body = getBody(doc)
    body.delete(2, 15)
    body.insert(2, 'different wording')

    const changedOutput = {
      pending: listPendingProposalSuggestions(doc),
      unapplicable: listUnapplicableProposals(doc),
    }
    body.delete(2, 17)
    body.insert(2, 'clear sentence.')

    const readOutput = () => ({
      changed: changedOutput,
      restored: {
        pending: listPendingProposalSuggestions(doc),
        unapplicable: listUnapplicableProposals(doc),
      },
    })
    expect(readOutput()).toEqual({
      changed: {
        pending: [],
        unapplicable: [{ id: 'proposal-a', note: 'Keep the central point.' }],
      },
      restored: {
        pending: [
          {
            from: 2,
            id: 'proposal-a',
            note: 'Keep the central point.',
            replacement: 'focused sentence.',
            to: 17,
          },
        ],
        unapplicable: [],
      },
    })
    doc.destroy()
  })

  it('supports an insertion into an empty body', () => {
    const first = new Y.Doc({ guid: 'article-a' })
    writeProposal(first, {
      id: 'proposal-a',
      from: 0,
      to: 0,
      original: '',
      replacement: 'A new opening.',
      note: 'Add a starting sentence.',
    })

    expect(listPendingProposalSuggestions(first)).toEqual([
      {
        from: 0,
        id: 'proposal-a',
        note: 'Add a starting sentence.',
        replacement: 'A new opening.',
        to: 0,
      },
    ])
    first.destroy()
  })

  it.each(['accepted', 'rejected'] as const)(
    'syncs the %s status to another article document',
    (status) => {
      const first = new Y.Doc({ guid: 'article-a' })
      const second = new Y.Doc({ guid: 'article-a' })
      setBody(first, 'A clear sentence.')
      writeProposal(first, {
        id: 'proposal-a',
        from: 2,
        to: 17,
        original: 'clear sentence.',
        replacement: 'focused sentence.',
        note: 'Keep the central point.',
      })
      Y.applyUpdate(second, Y.encodeStateAsUpdate(first))
      let observedChanges = 0
      const unobserve = observeProposals(second, () => {
        observedChanges += 1
      })
      setProposalStatus(first, 'proposal-a', status)
      Y.applyUpdate(second, Y.encodeStateAsUpdate(first))

      const readOutput = () => ({
        observedChanges,
        pendingOnSecond: listPendingProposalSuggestions(second),
        statusOnSecond: second
          .getMap<Y.Map<unknown>>('proposals')
          .get('proposal-a')
          ?.get('status'),
      })
      const expected = {
        observedChanges: 1,
        pendingOnSecond: [],
        statusOnSecond: status,
      }
      expect(readOutput()).toEqual(expected)
      unobserve()
      first.destroy()
      second.destroy()
    },
  )
})
