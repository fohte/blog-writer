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

function renderMemoDetail({
  isMobile,
  width,
  height,
  text = 'A title\n\nA body',
  legacy = false,
  dark = false,
}: {
  isMobile: boolean
  width: number
  height: number | 'auto'
  text?: string
  legacy?: boolean
  dark?: boolean
}): HTMLDivElement {
  const frameElement = document.createElement('div')
  frameElement.style.position = 'fixed'
  frameElement.style.top = '120px'
  frameElement.style.left = '0'
  frameElement.style.width = `${String(width)}px`
  frameElement.style.height = height === 'auto' ? height : `${String(height)}px`
  frameElement.style.display = 'flex'
  frameElement.style.flexDirection = 'column'
  frameElement.style.transform = 'translateZ(0)'
  if (dark) frameElement.classList.add('dark')
  document.body.append(frameElement)
  frame = frameElement

  const testDoc = new Y.Doc()
  doc = testDoc
  if (legacy) {
    const legacyMemo = new Y.Map<unknown>()
    legacyMemo.set('order', 0)
    legacyMemo.set('text', text)
    testDoc.getMap<Y.Map<unknown>>('memos').set('memo-test', legacyMemo)
  } else {
    const result = addMemo(testDoc, { id: 'memo-test', text, order: 0 })
    if (result.isErr()) throw result.error
  }
  const memo = listMemos(testDoc)[0]
  if (!memo) throw new Error('The memo fixture is missing')

  const rootElement = createRoot(frameElement)
  root = rootElement
  act(() => {
    rootElement.render(
      <MemoDetailView
        isMobile={isMobile}
        memo={memo}
        onBack={() => {}}
        onClose={() => {}}
        onDelete={() => {}}
        onTitleChange={() => {}}
      />,
    )
  })

  return frameElement
}

describe('MemoDetailView', () => {
  it('fits inside the visible mobile area when the keyboard reduces its height', async () => {
    await page.viewport(375, 812)
    const frameElement = renderMemoDetail({
      isMobile: true,
      width: 375,
      height: 400,
    })

    const detail = frameElement.querySelector<HTMLElement>(
      '[aria-label="メモの詳細"]',
    )
    if (!detail) throw new Error('The memo detail is missing')
    const readVisualAreaOutput = () => {
      const frameRect = frameElement.getBoundingClientRect()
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

  it('uses a 30px title line-height on phones', async () => {
    await page.viewport(375, 812)
    const frameElement = renderMemoDetail({
      isMobile: true,
      width: 375,
      height: 400,
    })

    const title = frameElement.querySelector<HTMLInputElement>(
      '[aria-label="メモのタイトル"]',
    )
    if (!title) throw new Error('The memo title is missing')

    const readTitleOutput = () => ({
      lineHeight: getComputedStyle(title).lineHeight,
    })
    expect(readTitleOutput()).toEqual({ lineHeight: '30px' })
  })

  it('uses the desktop header font size and artboard padding', async () => {
    await page.viewport(900, 812)
    const frameElement = renderMemoDetail({
      isMobile: false,
      width: 900,
      height: 400,
    })

    const header = frameElement.querySelector('header')
    const backButton = header?.querySelectorAll('button').item(0)
    const deleteButton = header?.querySelectorAll('button').item(1)
    if (!header || !backButton || !deleteButton)
      throw new Error('The memo header buttons are missing')

    const readDesktopHeaderOutput = () => ({
      headerFontSize: getComputedStyle(header).fontSize,
      headerPaddingLeft: getComputedStyle(header).paddingLeft,
      headerPaddingRight: getComputedStyle(header).paddingRight,
      backFontSize: getComputedStyle(backButton).fontSize,
      backPaddingLeft: getComputedStyle(backButton).paddingLeft,
      backPaddingRight: getComputedStyle(backButton).paddingRight,
      deleteFontSize: getComputedStyle(deleteButton).fontSize,
      deletePaddingLeft: getComputedStyle(deleteButton).paddingLeft,
      deletePaddingRight: getComputedStyle(deleteButton).paddingRight,
    })
    expect(readDesktopHeaderOutput()).toEqual({
      headerFontSize: '12px',
      headerPaddingLeft: '14px',
      headerPaddingRight: '14px',
      backFontSize: '12px',
      backPaddingLeft: '0px',
      backPaddingRight: '12px',
      deleteFontSize: '12px',
      deletePaddingLeft: '12px',
      deletePaddingRight: '0px',
    })
  })

  it('uses the stronger muted color for a read-only memo hint', async () => {
    await page.viewport(375, 812)
    const frameElement = renderMemoDetail({
      isMobile: true,
      width: 375,
      height: 400,
      text: 'An unconverted memo',
      legacy: true,
      dark: true,
    })

    const hint = frameElement.querySelector('section p')
    if (!hint) throw new Error('The read-only hint is missing')

    const readReadonlyHintOutput = () => ({
      color: getComputedStyle(hint).color,
    })
    expect(readReadonlyHintOutput()).toEqual({
      color: 'rgb(161, 161, 170)',
    })
  })

  it('uses the stronger muted color for the delete action', async () => {
    await page.viewport(900, 812)
    const frameElement = renderMemoDetail({
      isMobile: false,
      width: 900,
      height: 400,
      dark: true,
    })

    const deleteButton = frameElement
      .querySelector('header')
      ?.querySelectorAll('button')
      .item(1)
    if (!deleteButton) throw new Error('The delete action is missing')

    const readDeleteColorOutput = () => ({
      color: getComputedStyle(deleteButton).color,
    })
    expect(readDeleteColorOutput()).toEqual({
      color: 'rgb(161, 161, 170)',
    })
  })

  it.each([
    { label: '900x800', width: 900, height: 800 },
    { label: '1023x600', width: 1023, height: 600 },
    { label: '768x1024', width: 768, height: 1024 },
  ])(
    'focuses the body when its lower area is clicked at $label',
    async ({ width, height }) => {
      await page.viewport(width, height)
      // The stacked layout has no definite height for percentage min-heights to resolve against.
      const frameElement = renderMemoDetail({
        isMobile: false,
        width,
        height: 'auto',
        text: 'A title',
      })

      const bodyEditor = page.getByRole('textbox', { name: 'メモの本文' })
      await bodyEditor.click({ position: { x: 8, y: 180 } })

      const readBodyFocusOutput = () => ({
        bodyEditorHasFocus:
          frameElement.querySelector('.memo-detail-editor .cm-content') ===
          document.activeElement,
      })
      expect(readBodyFocusOutput()).toEqual({ bodyEditorHasFocus: true })
    },
  )

  it('lets the phone body editor shrink with a short visible area', async () => {
    await page.viewport(667, 375)
    const frameElement = renderMemoDetail({
      isMobile: true,
      width: 667,
      height: 175,
    })

    const detail = frameElement.querySelector<HTMLElement>(
      '[aria-label="メモの詳細"]',
    )
    const editorContainer = frameElement.querySelector<HTMLElement>(
      '[data-memo-body-container]',
    )
    if (!detail || !editorContainer)
      throw new Error('The phone memo editor layout is missing')

    const readShortViewportOutput = () => {
      const detailRect = detail.getBoundingClientRect()
      const editorRect = editorContainer.getBoundingClientRect()
      return {
        detailFitsVisibleArea:
          Math.round(detailRect.bottom) === 295 &&
          Math.round(detailRect.height) === 175,
        editorCanShrink: Math.round(editorRect.height) < 192,
        editorStaysInsideDetail: editorRect.bottom <= detailRect.bottom,
      }
    }
    expect(readShortViewportOutput()).toEqual({
      detailFitsVisibleArea: true,
      editorCanShrink: true,
      editorStaysInsideDetail: true,
    })
  })
})
