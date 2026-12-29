import '#index.css'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import * as Y from 'yjs'

import { addMemo, listMemos } from '#article/index'
import { MemoDetailView } from '#components/memo-detail-view'

let frame: HTMLDivElement | undefined
let root: Root | undefined
let doc: Y.Doc | undefined

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = undefined
  doc?.destroy()
  doc = undefined
  frame?.remove()
  frame = undefined
  vi.unstubAllGlobals()
})

describe('MemoDetailView', () => {
  it('fits inside the visible mobile area when the keyboard reduces its height', async () => {
    await page.viewport(375, 812)
    frame = document.createElement('div')
    frame.style.position = 'fixed'
    frame.style.top = '120px'
    frame.style.left = '0'
    frame.style.width = '375px'
    frame.style.height = '400px'
    frame.style.display = 'flex'
    frame.style.flexDirection = 'column'
    frame.style.transform = 'translateZ(0)'
    document.body.append(frame)
    doc = new Y.Doc()
    addMemo(doc, {
      id: 'memo-mobile',
      text: 'A title\n\nA body',
      order: 0,
    })
    const memo = listMemos(doc)[0]
    if (!memo) throw new Error('The memo fixture is missing')
    root = createRoot(frame)

    act(() => {
      root?.render(
        <MemoDetailView
          isMobile
          memo={memo}
          onBack={() => {}}
          onClose={() => {}}
          onDelete={() => {}}
          onTitleChange={() => {}}
        />,
      )
    })

    const detail = frame.querySelector<HTMLElement>('[aria-label="メモの詳細"]')
    if (!detail) throw new Error('The memo detail is missing')
    const readVisualAreaOutput = () => {
      const frameRect = frame.getBoundingClientRect()
      const detailRect = detail.getBoundingClientRect()
      return {
        frameBottom: Math.round(frameRect.bottom),
        detailBottom: Math.round(detailRect.bottom),
        frameHeight: Math.round(frameRect.height),
        detailHeight: Math.round(detailRect.height),
      }
    }
    expect(readVisualAreaOutput()).toEqual({
      frameBottom: 520,
      detailBottom: 520,
      frameHeight: 400,
      detailHeight: 400,
    })
  })
})
