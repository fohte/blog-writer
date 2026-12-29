import { indentUnit } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { act } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { yCollab } from 'y-codemirror.next'
import * as Y from 'yjs'

import { getBody, setBody } from '#article/body'
import { storedProposalExtension } from '#editor/stored-proposal-extension'
import { createMoveHistory } from '#outline/index'

const cleanups: (() => Promise<void>)[] = []

function writeProposal(
  doc: Y.Doc,
  { id = 'proposal-a', note = 'Keep the central point.' } = {},
) {
  const content = getBody(doc).toJSON()
  const proposal = new Y.Map<unknown>()
  proposal.set(
    'from',
    Y.relativePositionToJSON(
      Y.createRelativePositionFromTypeIndex(getBody(doc), 2, 1),
    ),
  )
  proposal.set(
    'to',
    Y.relativePositionToJSON(
      Y.createRelativePositionFromTypeIndex(getBody(doc), content.length, -1),
    ),
  )
  proposal.set('original', 'clear sentence.')
  proposal.set('replacement', 'focused sentence.')
  proposal.set('note', note)
  proposal.set('status', 'pending')
  proposal.set('createdAt', '2026-12-01T00:00:00.000Z')
  doc.getMap<Y.Map<unknown>>('proposals').set(id, proposal)
}

function createEditor({
  includeProposal = true,
}: { includeProposal?: boolean } = {}) {
  const doc = new Y.Doc()
  const content = 'A clear sentence.'
  setBody(doc, content)
  const body = getBody(doc)
  if (includeProposal) writeProposal(doc)
  const history = createMoveHistory(doc)
  const host = document.createElement('div')
  document.body.append(host)
  let view: EditorView | undefined
  act(() => {
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: content,
        selection: { anchor: 4 },
        extensions: [
          indentUnit.of('  '),
          history.extension,
          yCollab(body, null, { undoManager: false }),
          storedProposalExtension(doc),
        ],
      }),
    })
  })
  if (!view) throw new Error('The stored proposal editor did not mount')
  cleanups.push(async () => {
    await act(async () => {
      view?.destroy()
      await Promise.resolve()
      await Promise.resolve()
    })
    history.destroy()
    doc.destroy()
    host.remove()
  })
  return { body, doc, host }
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
  vi.unstubAllGlobals()
})

describe('stored proposal extension', () => {
  it.each([
    {
      action: '採用',
      expected: {
        body: 'A focused sentence.',
        status: 'accepted',
      },
    },
    {
      action: '却下',
      expected: {
        body: 'A clear sentence.',
        status: 'rejected',
      },
    },
  ])(
    'saves the $action decision to the shared article',
    async ({ action, expected }) => {
      const { body, doc, host } = createEditor()
      await act(async () => {
        await Promise.resolve()
      })
      const button = [...host.querySelectorAll('button')].find((candidate) =>
        candidate.textContent.startsWith(action),
      )
      if (!button) throw new Error(`Could not find the ${action} button`)
      await act(async () => {
        button.click()
        await Promise.resolve()
        await Promise.resolve()
      })

      const readOutput = () => ({
        body: body.toJSON(),
        status: doc
          .getMap<Y.Map<unknown>>('proposals')
          .get('proposal-a')
          ?.get('status'),
      })
      expect(readOutput()).toEqual(expected)
    },
  )

  it('shows a proposal received while the article is open', async () => {
    const { doc, host } = createEditor({ includeProposal: false })
    const peer = new Y.Doc({ guid: doc.guid })
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc))
    writeProposal(peer)
    await act(async () => {
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer))
      await Promise.resolve()
      await Promise.resolve()
    })

    const readOutput = () => ({
      note: host.querySelector('.suggestion-diff-note')?.textContent,
      status: doc
        .getMap<Y.Map<unknown>>('proposals')
        .get('proposal-a')
        ?.get('status'),
    })
    const expected = {
      note: 'Keep the central point.',
      status: 'pending',
    }
    expect(readOutput()).toEqual(expected)
    peer.destroy()
  })

  it('shows only the first of two overlapping stored proposals', async () => {
    const { doc, host } = createEditor({ includeProposal: false })
    act(() => {
      writeProposal(doc, { id: 'proposal-a', note: 'First reason.' })
      writeProposal(doc, { id: 'proposal-b', note: 'Second reason.' })
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    const readOutput = () => ({
      notes: [...host.querySelectorAll('.suggestion-diff-note')].map(
        (element) => element.textContent,
      ),
      statuses: [...doc.getMap<Y.Map<unknown>>('proposals').entries()].map(
        ([id, proposal]) => ({ id, status: proposal.get('status') }),
      ),
    })
    const expected = {
      notes: ['First reason.'],
      statuses: [
        { id: 'proposal-a', status: 'pending' },
        { id: 'proposal-b', status: 'pending' },
      ],
    }
    expect(readOutput()).toEqual(expected)
  })

  it('shows the next overlapping proposal after the first is rejected', async () => {
    const { doc, host } = createEditor({ includeProposal: false })
    act(() => {
      writeProposal(doc, { id: 'proposal-a', note: 'First reason.' })
      writeProposal(doc, { id: 'proposal-b', note: 'Second reason.' })
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    const rejectButton = [...host.querySelectorAll('button')].find((button) =>
      button.textContent.startsWith('却下'),
    )
    if (!rejectButton) throw new Error('Could not find the rejection button')
    await act(async () => {
      rejectButton.click()
      await Promise.resolve()
      await Promise.resolve()
    })

    const readOutput = () => ({
      notes: [...host.querySelectorAll('.suggestion-diff-note')].map(
        (element) => element.textContent,
      ),
      statuses: [...doc.getMap<Y.Map<unknown>>('proposals').entries()].map(
        ([id, proposal]) => ({ id, status: proposal.get('status') }),
      ),
    })
    const expected = {
      notes: ['Second reason.'],
      statuses: [
        { id: 'proposal-a', status: 'rejected' },
        { id: 'proposal-b', status: 'pending' },
      ],
    }
    expect(readOutput()).toEqual(expected)
  })

  it('hides a proposal rejected by another editor', async () => {
    const { doc, host } = createEditor()
    const peer = new Y.Doc({ guid: doc.guid })
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc))
    const proposal = peer.getMap<Y.Map<unknown>>('proposals').get('proposal-a')
    if (!proposal) throw new Error('Could not find the shared proposal')

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    const readOutput = () => ({
      notes: [...host.querySelectorAll('.suggestion-diff-note')].map(
        (element) => element.textContent,
      ),
      status: doc
        .getMap<Y.Map<unknown>>('proposals')
        .get('proposal-a')
        ?.get('status'),
    })
    const outputs = [readOutput()]
    proposal.set('status', 'rejected')
    await act(async () => {
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer))
      await Promise.resolve()
      await Promise.resolve()
    })
    outputs.push(readOutput())

    expect(outputs).toEqual([
      {
        notes: ['Keep the central point.'],
        status: 'pending',
      },
      {
        notes: [],
        status: 'rejected',
      },
    ])
    peer.destroy()
  })
})
