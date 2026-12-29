import '#index.css'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import * as Y from 'yjs'

import type { Memo } from '#article/index'
import { MemoPanelView } from '#components/memo-panel-view'

let host: HTMLDivElement | undefined
let root: Root | undefined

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
  vi.unstubAllGlobals()
})

function renderMemoPanelView({
  memos,
  isMobile,
  deletedExpanded = false,
  width,
  dark = false,
}: {
  memos: Memo[]
  isMobile: boolean
  deletedExpanded?: boolean
  width?: number
  dark?: boolean
}): HTMLDivElement {
  const panel = document.createElement('div')
  if (width !== undefined) panel.style.width = `${String(width)}px`
  if (dark) panel.classList.add('dark')
  document.body.append(panel)
  host = panel
  root = createRoot(panel)

  act(() => {
    root?.render(
      <MemoPanelView
        deletedExpanded={deletedExpanded}
        draft=""
        isMobile={isMobile}
        memos={memos}
        onAddMemo={() => {}}
        onDeleteMemo={() => {}}
        onDeletedExpandedChange={() => {}}
        onDraftChange={() => {}}
        onMoveMemo={() => {}}
        onOpenMemo={() => {}}
        onRestoreMemo={() => {}}
      />,
    )
  })

  return panel
}

function memoRowFixtures(): Memo[] {
  return [
    {
      id: 'memo-two-lines',
      title: 'A title',
      contentText: 'An excerpt',
      content: new Y.Text(),
      order: 0,
      state: { kind: 'unorganized' },
    },
    {
      id: 'memo-empty-title',
      title: '',
      contentText: 'An untitled excerpt',
      content: new Y.Text(),
      order: 1,
      state: { kind: 'unorganized' },
    },
    {
      id: 'memo-deleted',
      title: 'A deleted title',
      contentText: 'A deleted excerpt',
      content: new Y.Text(),
      order: 2,
      state: { kind: 'dismissed' },
    },
  ]
}

describe('MemoPanelView', () => {
  it('limits long row text and accessible names to short values', async () => {
    await page.viewport(1280, 800)
    const title = '標題'.repeat(40)
    const contentText = '本文'.repeat(100)
    const memo: Memo = {
      id: 'memo-long',
      title,
      contentText,
      content: new Y.Text(),
      order: 0,
      state: { kind: 'unorganized' },
    }
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)

    act(() => {
      root?.render(
        <MemoPanelView
          deletedExpanded={false}
          draft=""
          isMobile={false}
          memos={[memo]}
          onAddMemo={() => {}}
          onDeleteMemo={() => {}}
          onDeletedExpandedChange={() => {}}
          onDraftChange={() => {}}
          onMoveMemo={() => {}}
          onOpenMemo={() => {}}
          onRestoreMemo={() => {}}
        />,
      )
    })

    const excerpt = host.querySelector('[data-memo-excerpt]')?.textContent ?? ''
    const openButton = host.querySelector<HTMLButtonElement>('[data-memo-open]')
    const menuButton = host.querySelector<HTMLButtonElement>(
      '[aria-label^="メモ「"]',
    )
    const shortTitle = `${'標題'.repeat(16)}…`
    const readLongMemoOutput = () => ({
      excerpt,
      rowLabel: openButton?.getAttribute('aria-label'),
      menuLabel: menuButton?.getAttribute('aria-label'),
    })
    expect(readLongMemoOutput()).toEqual({
      excerpt: `${'本文'.repeat(80)}…`,
      rowLabel: `メモを開く: ${shortTitle}`,
      menuLabel: `メモ「${shortTitle}」の操作`,
    })
  })

  it('aligns desktop memo controls with their rows', async () => {
    await page.viewport(1280, 800)
    const panel = renderMemoPanelView({
      deletedExpanded: true,
      isMobile: false,
      memos: memoRowFixtures(),
      width: 480,
    })

    const activeRow = panel.querySelector<HTMLElement>(
      '[data-memo-id="memo-two-lines"]',
    )
    const activeMenu = activeRow?.querySelector<HTMLButtonElement>(
      'button[aria-label^="メモ「"]',
    )
    const deletedRow = panel.querySelector<HTMLElement>(
      '[data-memo-id="memo-deleted"]',
    )
    const restoreButton = deletedRow?.querySelector<HTMLButtonElement>('button')
    if (!activeRow || !activeMenu || !deletedRow || !restoreButton)
      throw new Error('The memo rows are missing')
    const readMemoRowStyleOutput = () => {
      const activeRowRect = activeRow.getBoundingClientRect()
      const activeMenuRect = activeMenu.getBoundingClientRect()
      const deletedRowRect = deletedRow.getBoundingClientRect()
      const restoreRect = restoreButton.getBoundingClientRect()
      return {
        activeMenuTopOffset: Math.round(activeMenuRect.top - activeRowRect.top),
        deletedRestoreIsVerticallyCentered:
          Math.abs(
            deletedRowRect.top +
              deletedRowRect.height / 2 -
              (restoreRect.top + restoreRect.height / 2),
          ) <= 1,
      }
    }
    expect(readMemoRowStyleOutput()).toEqual({
      activeMenuTopOffset: 8,
      deletedRestoreIsVerticallyCentered: true,
    })
  })

  it('uses strong muted color for memo excerpts and deleted memo labels', async () => {
    await page.viewport(1280, 800)
    const panel = renderMemoPanelView({
      deletedExpanded: true,
      dark: true,
      isMobile: false,
      memos: memoRowFixtures(),
      width: 480,
    })

    const activeRow = panel.querySelector('[data-memo-id="memo-two-lines"]')
    const untitledRow = panel.querySelector('[data-memo-id="memo-empty-title"]')
    const deletedRow = panel.querySelector('[data-memo-id="memo-deleted"]')
    const deletedToggle = Array.from(
      panel.querySelectorAll<HTMLButtonElement>('button'),
    ).find((button) => button.textContent.includes('削除したメモ'))
    const addMemoLabel = panel.querySelector<HTMLLabelElement>(
      'label[for="new-memo"]',
    )
    const activeMenu = activeRow?.querySelector<HTMLButtonElement>(
      'button[aria-label^="メモ「"]',
    )
    const activeExcerpt = activeRow?.querySelector<HTMLElement>(
      '[data-memo-excerpt]',
    )
    const untitledExcerpt = untitledRow?.querySelector<HTMLElement>(
      '[data-memo-excerpt]',
    )
    const deletedExcerpt = deletedRow?.querySelector<HTMLElement>(
      '[data-memo-excerpt]',
    )
    if (
      !activeExcerpt ||
      !untitledExcerpt ||
      !deletedExcerpt ||
      !deletedToggle ||
      !addMemoLabel ||
      !activeMenu
    )
      throw new Error('The memo text is missing')

    const readMemoColorOutput = () => ({
      activeExcerpt: getComputedStyle(activeExcerpt).color,
      untitledExcerpt: getComputedStyle(untitledExcerpt).color,
      deletedExcerpt: getComputedStyle(deletedExcerpt).color,
      deletedToggle: getComputedStyle(deletedToggle).color,
      addMemoLabel: getComputedStyle(addMemoLabel).color,
      activeMenu: getComputedStyle(activeMenu).color,
    })
    expect(readMemoColorOutput()).toEqual({
      activeExcerpt: 'rgb(161, 161, 170)',
      untitledExcerpt: 'rgb(161, 161, 170)',
      deletedExcerpt: 'rgb(161, 161, 170)',
      deletedToggle: 'rgb(161, 161, 170)',
      addMemoLabel: 'rgb(161, 161, 170)',
      activeMenu: 'rgb(161, 161, 170)',
    })
  })

  it('keeps the phone restore action at the thumb-sized height', async () => {
    await page.viewport(390, 844)
    const memo: Memo = {
      id: 'memo-phone-deleted',
      title: 'A deleted note',
      contentText: 'A short body.',
      content: new Y.Text(),
      order: 0,
      state: { kind: 'dismissed' },
    }
    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)

    act(() => {
      root?.render(
        <MemoPanelView
          deletedExpanded
          draft=""
          isMobile
          memos={[memo]}
          onAddMemo={() => {}}
          onDeleteMemo={() => {}}
          onDeletedExpandedChange={() => {}}
          onDraftChange={() => {}}
          onMoveMemo={() => {}}
          onOpenMemo={() => {}}
          onRestoreMemo={() => {}}
        />,
      )
    })

    const restoreButton = host.querySelector<HTMLButtonElement>(
      '[data-memo-id="memo-phone-deleted"] button',
    )
    if (!restoreButton) throw new Error('The phone restore action is missing')
    const readRestoreOutput = () => ({
      height: Math.round(restoreButton.getBoundingClientRect().height),
    })
    expect(readRestoreOutput()).toEqual({ height: 44 })
  })
})
