import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

import { setBody } from '#article/body'
import { UnapplicableProposalsNotice } from '#components/unapplicable-proposals-notice'

let host: HTMLDivElement | undefined
let root: Root | undefined
let doc: Y.Doc | undefined

function createUnapplicableProposalDoc() {
  const articleDoc = new Y.Doc()
  const body = 'A fresh sentence.'
  setBody(articleDoc, body)
  const proposal = new Y.Map<unknown>()
  proposal.set(
    'from',
    Y.relativePositionToJSON(
      Y.createRelativePositionFromTypeIndex(articleDoc.getText('body'), 0, 1),
    ),
  )
  proposal.set(
    'to',
    Y.relativePositionToJSON(
      Y.createRelativePositionFromTypeIndex(
        articleDoc.getText('body'),
        body.length,
        -1,
      ),
    ),
  )
  proposal.set('original', 'A clean sentence.')
  proposal.set('replacement', 'A focused sentence.')
  proposal.set('note', 'The sentence changed.')
  proposal.set('status', 'pending')
  proposal.set('createdAt', '2026-12-01T00:00:00.000Z')
  articleDoc.getMap<Y.Map<unknown>>('proposals').set('proposal-a', proposal)
  return articleDoc
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = undefined
  host?.remove()
  host = undefined
  doc?.destroy()
  doc = undefined
  vi.unstubAllGlobals()
})

describe('UnapplicableProposalsNotice', () => {
  it('marks a stale proposal as rejected when it is discarded', () => {
    const articleDoc = createUnapplicableProposalDoc()
    doc = articleDoc
    const container = document.createElement('div')
    host = container
    document.body.append(container)
    root = createRoot(container)

    act(() => {
      root?.render(<UnapplicableProposalsNotice doc={articleDoc} />)
    })
    const discard = container.querySelector('button')
    act(() => {
      discard?.click()
    })

    const readOutput = () => ({
      notice: container.querySelector('[aria-label="適用できない提案"]'),
      status: articleDoc
        .getMap<Y.Map<unknown>>('proposals')
        .get('proposal-a')
        ?.get('status'),
    })
    const expected = {
      notice: null,
      status: 'rejected',
    }
    expect(readOutput()).toEqual(expected)
  })

  it('hides the notice when the original text returns', () => {
    const articleDoc = createUnapplicableProposalDoc()
    doc = articleDoc
    const container = document.createElement('div')
    host = container
    document.body.append(container)
    root = createRoot(container)

    act(() => {
      root?.render(<UnapplicableProposalsNotice doc={articleDoc} />)
    })
    const before =
      container.querySelector('[aria-label="適用できない提案"]') !== null
    act(() => {
      setBody(articleDoc, 'A clean sentence.')
    })

    const readOutput = () => ({
      after:
        container.querySelector('[aria-label="適用できない提案"]') !== null,
      before,
    })
    const expected = { after: false, before: true }
    expect(readOutput()).toEqual(expected)
  })
})
