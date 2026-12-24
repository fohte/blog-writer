import '#index.css'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import * as Y from 'yjs'

import { getPremise, setPremise } from '#article/index'
import { ArticlePremisePanel } from '#components/article-premise-panel'

let host: HTMLDivElement | undefined
let root: Root | undefined
let doc: Y.Doc

function renderPanel() {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => {
    root?.render(<ArticlePremisePanel doc={doc} />)
  })
}

function receiveProposal(replacement: string) {
  act(() => {
    doc.getMap('fieldProposals').set(
      'proposal-a',
      new Y.Map<unknown>(
        Object.entries({
          field: 'audience',
          original: getPremise(doc).audience ?? '',
          replacement,
          note: '',
          status: 'pending',
          createdAt: '2026-12-08T21:40:00',
        }),
      ),
    )
  })
}

function readCards() {
  return [...(host?.querySelectorAll('[role="group"]') ?? [])].map((card) => ({
    name: card.getAttribute('aria-label'),
    buttons: [...card.querySelectorAll('button')].map(
      (button) => button.textContent,
    ),
  }))
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  await page.viewport(1024, 768)
  doc = new Y.Doc()
  setPremise(doc, 'audience', 'Gardeners')
})

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  doc.destroy()
  vi.unstubAllGlobals()
})

describe('ArticlePremisePanel', () => {
  it('shows a proposal that arrives, offers to replace a rewritten value, and applies it', async () => {
    renderPanel()
    receiveProposal('Weekend gardeners')
    const arrived = readCards()

    act(() => {
      setPremise(doc, 'audience', 'Balcony gardeners')
    })
    const rewritten = readCards()
    await act(async () => {
      await userEvent.click(
        page.getByRole('button', { name: '今の値を置き換える' }),
      )
    })

    const name = '想定読者の提案 · 12-08 21:40'
    const readResult = () => ({
      arrived,
      rewritten,
      premise: getPremise(doc),
      decided: readCards(),
    })
    expect(readResult()).toEqual({
      arrived: [{ name, buttons: ['却下', '採用'] }],
      rewritten: [{ name, buttons: ['却下', '今の値を置き換える'] }],
      premise: { audience: 'Weekend gardeners', purpose: null, claim: null },
      decided: [],
    })
  })

  it.each([
    { container: 'a page with room to spare', style: '' },
    {
      container: 'an overflowing scroll area',
      style: 'height: 200px; overflow-y: auto',
    },
  ])('keeps the written field in place in $container', async ({ style }) => {
    renderPanel()
    host?.setAttribute('style', style)
    const field = page.getByRole('textbox', { name: '主張' })
    await act(async () => {
      await userEvent.click(field)
    })
    const readTop = () =>
      Math.round(field.element().getBoundingClientRect().top)
    const before = readTop()

    receiveProposal('Weekend gardeners')

    const readResult = () => ({ cards: readCards().length, top: readTop() })
    expect(readResult()).toEqual({ cards: 1, top: before })
  })
})
