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
      excerptLength: Array.from(excerpt).length,
      excerptEndsWithEllipsis: excerpt.endsWith('…'),
      rowLabel: openButton?.getAttribute('aria-label'),
      menuLabel: menuButton?.getAttribute('aria-label'),
    })
    expect(readLongMemoOutput()).toEqual({
      excerptLength: 161,
      excerptEndsWithEllipsis: true,
      rowLabel: `メモを開く: ${shortTitle}`,
      menuLabel: `メモ「${shortTitle}」の操作`,
    })
  })
})
