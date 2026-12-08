import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'

import emptyProposalPositionFixture from '#article/empty-proposal-position-fixture.json'
import {
  getBody,
  listPendingProposalSuggestions,
  listUnapplicableProposals,
  observeProposals,
  setBody,
  setProposalStatus,
} from '#article/index'
import proposalPositionFixture from '#article/proposal-position-fixture.json'

function writeProposal(
  doc: Y.Doc,
  input: {
    id: string
    from: number
    to: number
    original: string
    replacement: string
    note: string
    relativePositionText?: Y.Text
  },
): void {
  const body = input.relativePositionText ?? getBody(doc)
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
  it('resolves the relative positions written by the Rust MCP server', () => {
    const doc = new Y.Doc()
    doc.clientID = proposalPositionFixture.positions.from.item.client
    setBody(doc, proposalPositionFixture.body)
    const proposal = new Y.Map<unknown>()
    proposal.set('from', proposalPositionFixture.positions.from)
    proposal.set('to', proposalPositionFixture.positions.to)
    proposal.set('original', proposalPositionFixture.original)
    proposal.set('replacement', '本文をより明確にします。')
    proposal.set('note', 'Clarify the sentence.')
    proposal.set('status', 'pending')
    proposal.set('createdAt', '2026-12-01T00:00:00.000Z')
    doc
      .getMap<Y.Map<unknown>>('proposals')
      .set('proposal-rust-position', proposal)

    const actual = listPendingProposalSuggestions(doc)
    expect(actual).toEqual([
      {
        id: 'proposal-rust-position',
        from: 15,
        to: 20,
        replacement: '本文をより明確にします。',
        note: 'Clarify the sentence.',
      },
    ])
    doc.destroy()
  })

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

    const initial = listPendingProposalSuggestions(first)
    setBody(first, 'x')

    const readOutput = () => ({
      afterTyping: {
        pending: listPendingProposalSuggestions(first),
        unapplicable: listUnapplicableProposals(first),
      },
      initial,
    })
    const expected = {
      afterTyping: {
        pending: [
          {
            from: 0,
            id: 'proposal-a',
            note: 'Add a starting sentence.',
            replacement: 'A new opening.',
            to: 0,
          },
        ],
        unapplicable: [],
      },
      initial: [
        {
          from: 0,
          id: 'proposal-a',
          note: 'Add a starting sentence.',
          replacement: 'A new opening.',
          to: 0,
        },
      ],
    }
    expect(readOutput()).toEqual(expected)
    first.destroy()
  })

  it('makes a proposal with an unresolved body range discardable', () => {
    const doc = new Y.Doc()
    setBody(doc, 'A clear sentence.')
    writeProposal(doc, {
      id: 'proposal-a',
      from: 0,
      to: 1,
      original: 'A',
      replacement: 'An',
      note: 'Keep the sentence readable.',
      relativePositionText: doc.getText('other'),
    })

    const readOutput = () => ({
      pending: listPendingProposalSuggestions(doc),
      unapplicable: listUnapplicableProposals(doc),
    })
    const expected = {
      pending: [],
      unapplicable: [{ id: 'proposal-a', note: 'Keep the sentence readable.' }],
    }
    expect(readOutput()).toEqual(expected)
    doc.destroy()
  })

  it('resolves an empty-body insertion position created by Yrs', () => {
    const doc = new Y.Doc({ guid: 'article-a' })
    const proposal = new Y.Map<unknown>()
    proposal.set('from', emptyProposalPositionFixture.positions.from)
    proposal.set('to', emptyProposalPositionFixture.positions.to)
    proposal.set('original', emptyProposalPositionFixture.original)
    proposal.set('replacement', 'A new opening.')
    proposal.set('note', 'Add a starting sentence.')
    proposal.set('status', 'pending')
    proposal.set('createdAt', '2025-01-01T00:00:00.000Z')
    doc.getMap<Y.Map<unknown>>('proposals').set('proposal-a', proposal)

    const initial = listPendingProposalSuggestions(doc)
    const readOutput = () => ({
      afterTyping: {
        pending: listPendingProposalSuggestions(doc),
        unapplicable: listUnapplicableProposals(doc),
      },
      initial,
    })
    setBody(doc, 'x')

    expect(readOutput()).toEqual({
      afterTyping: {
        pending: [
          {
            from: 0,
            id: 'proposal-a',
            note: 'Add a starting sentence.',
            replacement: 'A new opening.',
            to: 0,
          },
        ],
        unapplicable: [],
      },
      initial: [
        {
          from: 0,
          id: 'proposal-a',
          note: 'Add a starting sentence.',
          replacement: 'A new opening.',
          to: 0,
        },
      ],
    })
    doc.destroy()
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
