import '#index.css'

import { EditorSelection } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import type { Result } from 'neverthrow'
import { ok, okAsync } from 'neverthrow'
import { act, StrictMode, useRef, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import * as Y from 'yjs'

import {
  addMemo,
  addSource,
  dismissMemo,
  getBody,
  listMemos,
  moveBlock,
  setBody,
  type Source,
} from '#article/index'
import type { ArticleEditorContext } from '#components/article-editor-types'
import type { ArticleEditorIntegrationProps } from '#components/article-editor-view'
import { SourceDetailView } from '#components/source-detail-view'
import type { Article, SyncClientApi } from '#lib/sync-client'
import { ArticleEditorPage } from '#pages/article-editor-page'
import { ArticleWorkspace } from '#pages/article-workspace'

let host: HTMLDivElement | undefined
let root: Root | undefined
let doc: Y.Doc | undefined
let additionalDocs: Y.Doc[] = []

type WorkspaceOptions = ArticleEditorIntegrationProps & {
  error?: string
  requiresAuthentication?: boolean
  syncStatus?: 'saved' | 'unsynced' | 'syncing' | 'synced'
  syncedAt?: number
}

function renderWorkspace(
  article: Article,
  articleDoc: Y.Doc,
  {
    error,
    requiresAuthentication = false,
    syncStatus = 'synced',
    syncedAt,
    ...integrations
  }: WorkspaceOptions = {},
) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)

  function ArticleWorkspaceHarness() {
    const [articles, setArticles] = useState([article])
    const [selectedArticleId, setSelectedArticleId] = useState<string | null>(
      null,
    )
    const [publishActive, setPublishActive] = useState(false)
    const publishIntegration = integrations.publish
    const articlesRef = useRef(articles)
    const [client] = useState<SyncClientApi>(() => ({
      start: () => okAsync(undefined),
      getArticleIndexState: () => 'synced',
      openDocument: () => ok(articleDoc),
      createArticle: () => ok(article),
      duplicateArticle: () => okAsync(article),
      trashArticle: () => ok(undefined),
      restoreArticle: () => ok(undefined),
      updateArticleTitle: (id, title) => {
        setArticles((currentArticles) => {
          const nextArticles = currentArticles.map((currentArticle) =>
            currentArticle.id === id
              ? { ...currentArticle, title }
              : currentArticle,
          )
          articlesRef.current = nextArticles
          return nextArticles
        })
        return ok(undefined)
      },
      updateArticleExportSettings: () => ok(undefined),
      recordSharedArticle: () => ok(undefined),
      listArticles: () => articlesRef.current,
      isLoadingLocalCopy: () => false,
      readArticleBody: () => '',
      getArticleSummary: () => undefined,
      getStatus: () => syncStatus,
      getSyncedAt: () => syncedAt,
      hasContent: () => true,
      reconnect: () => {},
      getConnectionFailureCount: () => 0,
      getError: () => undefined,
      requiresAuthentication: () => requiresAuthentication,
      subscribe: () => () => {},
      destroy: () => {},
    }))

    return (
      <StrictMode>
        <ArticleWorkspace
          readArticlePull={() => undefined}
          articles={articles}
          client={client}
          error={error}
          onCreateArticle={() => undefined}
          onDuplicateArticle={() => {}}
          duplicatingIds={[]}
          duplicateFailure={undefined}
          onOpenArticle={(id) => {
            setSelectedArticleId(id ?? null)
          }}
          onRestoreArticle={() => {}}
          onTrashArticle={() => {}}
          ready
          requiresAuthentication={requiresAuthentication}
          selectedArticleId={selectedArticleId}
          statuses={{ [article.id]: syncStatus }}
          {...integrations}
          publish={{
            active: publishActive,
            available: publishIntegration?.available ?? false,
            onClose: () => {
              setPublishActive(false)
              publishIntegration?.onClose()
            },
            onOpen: () => {
              setPublishActive(true)
              publishIntegration?.onOpen()
            },
            screen: publishIntegration?.screen ?? (() => null),
          }}
        />
      </StrictMode>
    )
  }

  act(() => {
    root?.render(<ArticleWorkspaceHarness />)
  })
}

function modifierKey() {
  return navigator.platform.includes('Mac') ? 'Meta' : 'Control'
}

function getSideColumnSeparator() {
  const separator = host?.querySelector<HTMLElement>('[role="separator"]')
  if (!separator) throw new Error('The side column separator was not rendered')
  return separator
}

function getSideColumn() {
  const sideColumn = host?.querySelector<HTMLElement>('aside')
  if (!sideColumn) throw new Error('The side column was not rendered')
  return sideColumn
}

const sourceDetailFixture = {
  id: 'source-layout',
  kind: 'file',
  title: 'Reference document',
  url: null,
  fileName: 'reference.md',
  checkedAt: '2026-12-10T00:00:00.000Z',
  publishedAt: null,
  status: 'ready',
  summary: '',
  addedAt: null,
} satisfies Source

const longSourceBody = Array.from(
  { length: 100 },
  (_, index) => `Reference line ${(index + 1).toString()}`,
).join('\n')

function SourceDetailPanelFixture({
  context,
}: {
  context: ArticleEditorContext
}) {
  const [open, setOpen] = useState(false)
  if (!open) {
    return (
      <button
        onClick={() => {
          context.onSourceDetailOpenChange?.(true)
          setOpen(true)
        }}
        type="button"
      >
        Open source detail
      </button>
    )
  }

  const close = () => {
    context.onSourceDetailOpenChange?.(false)
    setOpen(false)
  }
  return (
    <section aria-label="資料の詳細" className="flex h-full min-h-0 flex-col">
      <SourceDetailView
        bodyState={{ kind: 'loaded', body: longSourceBody }}
        editedEvidenceCount={0}
        findings={[]}
        isMobile={context.isMobile}
        onBack={close}
        onClose={close}
        onRetry={() => {}}
        source={sourceDetailFixture}
      />
    </section>
  )
}

function readSourceDetailScrollOutput({
  body,
  header,
  tabs,
  headerTop,
  tabsTop,
}: {
  body: HTMLElement
  header: HTMLElement
  tabs: HTMLElement
  headerTop: number
  tabsTop: number
}) {
  return {
    bodyCanScroll: body.scrollHeight > body.clientHeight,
    bodyScrolled: body.scrollTop > 0,
    headerStayedFixed: header.getBoundingClientRect().top === headerTop,
    tabsStayedFixed: tabs.getBoundingClientRect().top === tabsTop,
  }
}

function readSeparatorCount() {
  return {
    separatorCount: host?.querySelectorAll('[role="separator"]').length,
  }
}

async function waitForSeparatorCount(separatorCount: number) {
  await vi.waitFor(() => {
    expect(readSeparatorCount()).toEqual({ separatorCount })
  })
}

function readStackedResizeOutput() {
  return {
    cursorOverrideActive: document.body.hasAttribute('data-column-resizing'),
    savedWidth: window.localStorage.getItem(
      'blog-writer.article-editor.side-column-width',
    ),
    separatorCount: readSeparatorCount().separatorCount,
  }
}

function readColumnOrder() {
  const main = host?.querySelector('main')
  const columns = main?.parentElement
  if (!main || !columns) throw new Error('The editor columns were not rendered')
  return Array.from(
    columns.querySelectorAll('main, [role="separator"], aside'),
  ).map((element) => {
    if (element.tagName === 'MAIN') return 'body'
    if (element.getAttribute('role') === 'separator') return 'separator'
    return 'side-column'
  })
}

function readSideColumnOutput(separator: HTMLElement) {
  return {
    max: separator.getAttribute('aria-valuemax'),
    min: separator.getAttribute('aria-valuemin'),
    savedWidth: window.localStorage.getItem(
      'blog-writer.article-editor.side-column-width',
    ),
    sideColumnWidth: getSideColumn().getBoundingClientRect().width,
    width: separator.getAttribute('aria-valuenow'),
  }
}

function readSideColumnLayout(sideColumn: HTMLElement, parent: HTMLElement) {
  return {
    contentScrolls:
      sideColumn.scrollHeight > sideColumn.clientHeight &&
      sideColumn.scrollTop > 0,
    fillsWrapper:
      Math.round(sideColumn.getBoundingClientRect().height) ===
      Math.round(parent.getBoundingClientRect().height),
  }
}

function readOutlinePanelLayout() {
  const nav = host?.querySelector<HTMLElement>('nav[aria-label="構成"]')
  const parent = nav?.parentElement
  if (!nav || !parent) throw new Error('The outline column was not rendered')
  return {
    fillsStackWidth:
      Math.round(nav.getBoundingClientRect().width) ===
      Math.round(parent.getBoundingClientRect().width),
  }
}

function readSeparatorGeometry(separator: HTMLElement) {
  const sideColumn = getSideColumn()
  const bounds = separator.getBoundingClientRect()
  return {
    fillsSideColumnHeight:
      Math.round(bounds.height) ===
      Math.round(sideColumn.getBoundingClientRect().height),
    hitsAtBottom:
      document.elementFromPoint(bounds.left + 1, bounds.bottom - 1) ===
      separator,
    hitsAtTop:
      document.elementFromPoint(bounds.left + 1, bounds.top + 1) === separator,
    leftOffset: Math.round(
      bounds.left - sideColumn.getBoundingClientRect().left,
    ),
    width: bounds.width,
  }
}

function readSeparatorHighlight() {
  return {
    highlighted:
      window.getComputedStyle(getSideColumnSeparator()).backgroundColor ===
      'rgb(250, 250, 250)',
  }
}

function readResizeCursorOutput(separator: HTMLElement) {
  const cursorTarget = host?.querySelector<HTMLElement>('[role="tab"]')
  if (!cursorTarget) throw new Error('The side-column tab was not rendered')
  return {
    cursorOverrideActive: document.body.hasAttribute('data-column-resizing'),
    hasResizeGraphic: separator.querySelector('svg') !== null,
    sideColumnCursor: window.getComputedStyle(cursorTarget).cursor,
    separatorCursor: window.getComputedStyle(separator).cursor,
  }
}

function createArticle(id: string, title = 'A useful article'): Article {
  return { createdAt: Date.UTC(2026, 0, 15), id, title }
}

async function openArticle(
  article: Article,
  workspaceOptions: WorkspaceOptions = {},
  body = '# Heading\n',
) {
  const articleDoc = new Y.Doc()
  doc = articleDoc
  setBody(articleDoc, body)
  renderWorkspace(article, articleDoc, workspaceOptions)
  await act(async () => {
    await userEvent.click(page.getByRole('button', { name: article.title }))
  })
  return articleDoc
}

function unmountWorkspace() {
  act(() => root?.unmount())
  root = undefined
  host?.remove()
  host = undefined
  doc?.destroy()
  doc = undefined
}

function dispatchPointerEvent(
  target: HTMLElement,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  clientX: number,
  pointerId = 1,
) {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerId,
      pointerType: 'mouse',
      button: type === 'pointerdown' ? 0 : -1,
      buttons: type === 'pointerdown' || type === 'pointermove' ? 1 : 0,
      clientX,
    }),
  )
}

function dispatchPointerOut(target: HTMLElement, relatedTarget: Element) {
  target.dispatchEvent(
    new PointerEvent('pointerout', {
      bubbles: true,
      cancelable: true,
      relatedTarget,
      pointerId: 1,
      pointerType: 'mouse',
    }),
  )
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  await page.viewport(1280, 800)
  window.localStorage.removeItem('blog-writer.article-editor.side-column-width')
  // The list these tests pass through reads the article counts.
  const browserFetch = window.fetch.bind(window)
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
    input === '/api/articles/summaries'
      ? Promise.resolve(Response.json({ articles: [] }))
      : browserFetch(input, init),
  )
})

afterEach(() => {
  unmountWorkspace()
  for (const additionalDoc of additionalDocs) additionalDoc.destroy()
  additionalDocs = []
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  window.localStorage.removeItem('blog-writer.article-editor.side-column-width')
})

describe('article editor screen', () => {
  it('resizes the side column in both directions with arrow keys', async () => {
    const article = createArticle('article-keyboard-resize')
    await openArticle(article)
    const separatorLocator = page.getByRole('separator', { name: '列の幅' })
    const separator = getSideColumnSeparator()
    await act(async () => {
      await userEvent.click(separatorLocator)
    })
    const widths: Array<string | null> = []
    await act(async () => {
      await userEvent.keyboard('{ArrowLeft}')
      widths.push(separator.getAttribute('aria-valuenow'))
      await userEvent.keyboard('{ArrowRight}')
      widths.push(separator.getAttribute('aria-valuenow'))
    })

    expect(widths).toEqual(['496', '480'])
  })

  it('does not resize the side column with modified arrow keys', async () => {
    const article = createArticle('article-modified-key-resize')
    await openArticle(article)
    const separator = getSideColumnSeparator()
    const modifiedArrowKeys = [
      { altKey: true },
      { ctrlKey: true },
      { metaKey: true },
      { shiftKey: true },
    ]
    act(() => {
      for (const modifiers of modifiedArrowKeys) {
        separator.dispatchEvent(
          new KeyboardEvent('keydown', {
            bubbles: true,
            key: 'ArrowLeft',
            ...modifiers,
          }),
        )
      }
    })

    expect(readSideColumnOutput(separator)).toEqual({
      max: '536',
      min: '340',
      savedWidth: null,
      sideColumnWidth: 480,
      width: '480',
    })
  })

  it('keeps the resize cursor active outside the boundary while dragging', async () => {
    const article = createArticle('article-resize-cursor')
    await openArticle(article)
    const separator = getSideColumnSeparator()
    const cursorTarget = host?.querySelector<HTMLElement>('[role="tab"]')
    if (!cursorTarget) throw new Error('The side-column tab was not rendered')
    cursorTarget.style.cursor = 'wait'
    const cursorStates: Array<ReturnType<typeof readResizeCursorOutput>> = []
    act(() => {
      dispatchPointerEvent(separator, 'pointerdown', 100)
      dispatchPointerEvent(separator, 'pointermove', -100)
    })
    cursorStates.push(readResizeCursorOutput(separator))
    act(() => {
      dispatchPointerEvent(separator, 'pointerup', -100)
    })
    cursorStates.push(readResizeCursorOutput(separator))

    expect(cursorStates).toEqual([
      {
        cursorOverrideActive: true,
        hasResizeGraphic: false,
        sideColumnCursor: 'col-resize',
        separatorCursor: 'col-resize',
      },
      {
        cursorOverrideActive: false,
        hasResizeGraphic: false,
        sideColumnCursor: 'wait',
        separatorCursor: 'col-resize',
      },
    ])
  })

  it('does not select side-column text during a real pointer drag', async () => {
    await openArticle(createArticle('article-resize-text-selection'))

    await act(async () => {
      await userEvent.dragAndDrop(
        page.getByRole('separator', { name: '列の幅' }),
        page.getByRole('tab', { name: 'メモ' }),
      )
    })

    expect(window.getSelection()?.toString() ?? '').toBe('')
  })

  it('places the separator between the body and side column in tab order', async () => {
    await openArticle(createArticle('article-separator-order'))

    expect(readColumnOrder()).toEqual(['body', 'separator', 'side-column'])
  })

  it('makes the separator line draggable along the full column height', async () => {
    await openArticle(createArticle('article-separator-height'))

    expect(readSeparatorGeometry(getSideColumnSeparator())).toEqual({
      fillsSideColumnHeight: true,
      hitsAtBottom: true,
      hitsAtTop: true,
      leftOffset: -1,
      width: 3,
    })
  })

  it('highlights the separator when focused with the pointer outside it', async () => {
    await openArticle(createArticle('article-resize-focus-highlight'))
    const separator = getSideColumnSeparator()
    await act(async () => {
      await userEvent.hover(document.body)
    })
    act(() => {
      separator.focus()
    })

    expect(readSeparatorHighlight()).toEqual({ highlighted: true })
  })

  it.each(['focused', 'hovered'] as const)(
    'clears the separator highlight after the desktop boundary is crossed while %s',
    async (interaction) => {
      await openArticle(createArticle(`article-resize-${interaction}-reset`))
      const separator = page.getByRole('separator', { name: '列の幅' })
      await act(async () => {
        if (interaction === 'focused') await userEvent.click(separator)
        else await userEvent.hover(separator)
      })
      expect(readSeparatorHighlight()).toEqual({ highlighted: true })

      await act(async () => {
        await page.viewport(900, 800)
      })
      await waitForSeparatorCount(0)
      await act(async () => {
        await userEvent.hover(document.body)
        await page.viewport(1280, 800)
      })
      await waitForSeparatorCount(1)

      expect(readSeparatorHighlight()).toEqual({ highlighted: false })
    },
  )

  it('keeps the separator highlighted during a drag after focus and hover end', async () => {
    await openArticle(createArticle('article-resize-drag-highlight'))
    const separator = getSideColumnSeparator()
    const state: boolean[] = []
    act(() => {
      dispatchPointerEvent(separator, 'pointerdown', 100)
    })
    act(() => {
      separator.blur()
      dispatchPointerOut(separator, document.body)
    })
    state.push(document.activeElement === separator)
    state.push(readSeparatorHighlight().highlighted)
    act(() => {
      dispatchPointerEvent(separator, 'pointerup', 100)
    })
    state.push(readSeparatorHighlight().highlighted)

    expect(state).toEqual([false, true, false])
  })

  it('saves the final width once when pointer resizing ends', async () => {
    const article = createArticle('article-pointer-resize')
    await openArticle(article)
    const separator = getSideColumnSeparator()
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    act(() => {
      dispatchPointerEvent(separator, 'pointerdown', 100)
      dispatchPointerEvent(separator, 'pointermove', 80)
      dispatchPointerEvent(separator, 'pointerup', 80)
    })

    const persistedWidths = setItem.mock.calls
      .filter(([key]) => key === 'blog-writer.article-editor.side-column-width')
      .map(([, value]) => value)
    expect(persistedWidths).toEqual(['500'])
    expect(readSideColumnOutput(separator)).toEqual({
      max: '536',
      min: '340',
      savedWidth: '500',
      sideColumnWidth: 500,
      width: '500',
    })
  })

  it('stops and saves pointer resizing when the columns become stacked', async () => {
    await openArticle(createArticle('article-resize-viewport-change'))
    const separator = getSideColumnSeparator()
    act(() => {
      dispatchPointerEvent(separator, 'pointerdown', 100)
      dispatchPointerEvent(separator, 'pointermove', 84)
    })
    await act(async () => {
      await page.viewport(900, 800)
    })

    await vi.waitFor(() => {
      expect(readStackedResizeOutput()).toEqual({
        cursorOverrideActive: false,
        savedWidth: '496',
        separatorCount: 0,
      })
    })

    await act(async () => {
      await page.viewport(1280, 800)
    })
    await waitForSeparatorCount(1)
    expect(readSideColumnOutput(getSideColumnSeparator())).toEqual({
      max: '536',
      min: '340',
      savedWidth: '496',
      sideColumnWidth: 496,
      width: '496',
    })
  })

  it.each(['pointerup', 'pointercancel'] as const)(
    'stops resizing after %s',
    async (endEvent) => {
      const article = createArticle(`article-${endEvent}-resize`)
      await openArticle(article)
      const separator = getSideColumnSeparator()
      const postEndWidths: Array<string | null> = []

      act(() => {
        dispatchPointerEvent(separator, 'pointerdown', 100)
        dispatchPointerEvent(separator, 'pointermove', 80)
        dispatchPointerEvent(separator, endEvent, 80)
      })
      postEndWidths.push(separator.getAttribute('aria-valuenow'))
      act(() => {
        dispatchPointerEvent(separator, 'pointermove', 60)
      })
      postEndWidths.push(separator.getAttribute('aria-valuenow'))

      expect(postEndWidths).toEqual(['500', '500'])
    },
  )

  it('resets the saved side column width to 480 pixels on double click', async () => {
    window.localStorage.setItem(
      'blog-writer.article-editor.side-column-width',
      '620',
    )
    const article = createArticle('article-reset-width')
    await openArticle(article)
    const separator = getSideColumnSeparator()
    await act(async () => {
      await userEvent.dblClick(page.getByRole('separator', { name: '列の幅' }))
    })

    expect(readSideColumnOutput(separator)).toEqual({
      max: '536',
      min: '340',
      savedWidth: '480',
      sideColumnWidth: 480,
      width: '480',
    })
  })

  it('keeps a saved width above the current maximum when resizing cannot grow it', async () => {
    window.localStorage.setItem(
      'blog-writer.article-editor.side-column-width',
      '640',
    )
    const article = createArticle('article-capped-width')
    await openArticle(article)
    const separator = getSideColumnSeparator()
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    await act(async () => {
      await userEvent.click(page.getByRole('separator', { name: '列の幅' }))
      await userEvent.keyboard('{ArrowLeft}')
    })
    act(() => {
      dispatchPointerEvent(separator, 'pointerdown', 100)
      dispatchPointerEvent(separator, 'pointermove', 80)
      dispatchPointerEvent(separator, 'pointerup', 80)
    })
    await act(async () => {
      await page.viewport(1440, 800)
    })
    await vi.waitFor(() => {
      expect(readSideColumnOutput(separator)).toEqual({
        max: '696',
        min: '340',
        savedWidth: '640',
        sideColumnWidth: 640,
        width: '640',
      })
    })

    const persistedWidths = setItem.mock.calls
      .filter(([key]) => key === 'blog-writer.article-editor.side-column-width')
      .map(([, value]) => value)
    expect(persistedWidths).toEqual([])
  })

  it('shares the saved width between articles and outline mode', async () => {
    window.localStorage.setItem(
      'blog-writer.article-editor.side-column-width',
      '640',
    )
    const article = createArticle('article-saved-width-first')
    await openArticle(article)
    expect(readSideColumnOutput(getSideColumnSeparator())).toEqual({
      max: '536',
      min: '340',
      savedWidth: '640',
      sideColumnWidth: 536,
      width: '536',
    })

    unmountWorkspace()
    const nextArticle = createArticle(
      'article-saved-width-next',
      'Another article',
    )
    await openArticle(nextArticle)
    await vi.waitFor(() => {
      expect(host?.querySelector('.cm-content')).not.toBeNull()
    })
    const modifier = modifierKey()
    await act(async () => {
      await userEvent.keyboard(`{${modifier}>}{Shift>}O{/Shift}{/${modifier}}`)
    })

    const nextSeparator = getSideColumnSeparator()
    expect(readSideColumnOutput(nextSeparator)).toEqual({
      max: '800',
      min: '340',
      savedWidth: '640',
      sideColumnWidth: 640,
      width: '640',
    })
  })

  it.each([768, 900, 1023])(
    'keeps the outline column full width at %i pixels',
    async (viewportWidth) => {
      await act(async () => {
        await page.viewport(viewportWidth, 800)
      })
      await openArticle(
        createArticle(`article-outline-width-${String(viewportWidth)}`),
      )

      await vi.waitFor(() => {
        expect(readOutlinePanelLayout()).toEqual({ fillsStackWidth: true })
      })
    },
  )

  it('keeps the 340 pixel minimum when the desktop columns are too narrow', async () => {
    await act(async () => {
      await page.viewport(1024, 800)
    })
    await openArticle(createArticle('article-minimum-width'))

    const separator = getSideColumnSeparator()
    expect(readSideColumnOutput(separator)).toEqual({
      max: '340',
      min: '340',
      savedWidth: null,
      sideColumnWidth: 340,
      width: '340',
    })
  })

  it('restores the default width after it cannot fit on a narrow desktop screen', async () => {
    await act(async () => {
      await page.viewport(1024, 800)
    })
    await openArticle(createArticle('article-narrow-default-width'))
    const separator = getSideColumnSeparator()
    await act(async () => {
      await userEvent.dblClick(page.getByRole('separator', { name: '列の幅' }))
    })
    expect(readSideColumnOutput(separator)).toEqual({
      max: '340',
      min: '340',
      savedWidth: '480',
      sideColumnWidth: 340,
      width: '340',
    })

    await act(async () => {
      await page.viewport(1280, 800)
    })
    await vi.waitFor(() => {
      expect(readSideColumnOutput(separator)).toEqual({
        max: '536',
        min: '340',
        savedWidth: '480',
        sideColumnWidth: 480,
        width: '480',
      })
    })
  })

  it.each([900, 375])(
    'hides the separator at %i pixels wide',
    async (viewportWidth) => {
      await openArticle(
        createArticle(`article-hidden-${String(viewportWidth)}`),
      )
      await act(async () => {
        await page.viewport(viewportWidth, viewportWidth === 375 ? 812 : 800)
      })

      await vi.waitFor(() => {
        expect(readSeparatorCount()).toEqual({ separatorCount: 0 })
      })
    },
  )

  it.each([
    ['abc', '480'],
    ['100', '340'],
  ] as const)(
    'normalizes an invalid saved width %s to %s pixels',
    async (savedWidth, expectedWidth) => {
      window.localStorage.setItem(
        'blog-writer.article-editor.side-column-width',
        savedWidth,
      )
      await openArticle(createArticle(`article-invalid-width-${savedWidth}`))

      expect(readSideColumnOutput(getSideColumnSeparator())).toEqual({
        max: '536',
        min: '340',
        savedWidth,
        sideColumnWidth: Number(expectedWidth),
        width: expectedWidth,
      })
    },
  )

  it('keeps long side panel content inside its own scroll area', async () => {
    await openArticle(createArticle('article-long-side-panel'), {
      sourcesPanel: (
        <section style={{ height: 1200 }}>Long reference material</section>
      ),
    })
    await act(async () => {
      await userEvent.click(page.getByRole('tab', { name: '資料' }))
    })

    const sideColumn = getSideColumn()
    const parent = sideColumn.parentElement
    if (!parent) throw new Error('The side column wrapper was not rendered')
    await vi.waitFor(() => {
      sideColumn.scrollTop = 100
      expect(readSideColumnLayout(sideColumn, parent)).toEqual({
        contentScrolls: true,
        fillsWrapper: true,
      })
    })
  })

  it('keeps the tablet source list stacked with document scrolling', async () => {
    await page.viewport(900, 800)
    await openArticle(createArticle('article-tablet-source-list'), {
      sourcesPanel: (
        <section aria-label="Long source list" style={{ height: 1200 }}>
          Long source list
        </section>
      ),
    })
    await act(async () => {
      await userEvent.click(page.getByRole('tab', { name: '資料' }))
    })

    const readTabletLayout = () => {
      const main = host?.querySelector<HTMLElement>('main')
      const aside = host?.querySelector<HTMLElement>('aside')
      if (!main || !aside)
        throw new Error('The editor columns were not rendered')
      return {
        asideBelowMain:
          aside.getBoundingClientRect().top >=
          main.getBoundingClientRect().bottom,
        asideOverflow: window.getComputedStyle(aside).overflowY,
        documentOverflows:
          document.documentElement.scrollHeight > window.innerHeight,
        sourceListText: aside.querySelector('[aria-label="Long source list"]')
          ?.textContent,
      }
    }
    expect(readTabletLayout()).toEqual({
      asideBelowMain: true,
      asideOverflow: 'visible',
      documentOverflows: true,
      sourceListText: 'Long source list',
    })
  })

  it('keeps the source detail header and tabs fixed while its body scrolls', async () => {
    await openArticle(createArticle('article-source-detail-layout'), {
      sourcesPanel: (context) => <SourceDetailPanelFixture context={context} />,
    })
    await act(async () => {
      await userEvent.click(page.getByRole('tab', { name: '資料' }))
      await userEvent.click(
        page.getByRole('button', { name: 'Open source detail' }),
      )
    })

    const detail = host?.querySelector('[aria-label="資料の詳細"]')
    const body = detail?.querySelector<HTMLElement>(
      '[role="region"][aria-label="資料の内容"]',
    )
    const header = detail?.querySelector<HTMLElement>('header')
    const tabs = host?.querySelector<HTMLElement>('[role="tablist"]')
    if (!body || !header || !tabs)
      throw new Error('The source detail layout was not rendered')
    const headerTop = header.getBoundingClientRect().top
    const tabsTop = tabs.getBoundingClientRect().top
    body.scrollTop = body.scrollHeight

    expect(
      readSourceDetailScrollOutput({ body, header, tabs, headerTop, tabsTop }),
    ).toEqual({
      bodyCanScroll: true,
      bodyScrolled: true,
      headerStayedFixed: true,
      tabsStayedFixed: true,
    })
  })

  it('keeps the same width when switching side column tabs', async () => {
    const article = createArticle('article-tabs-share-width')
    await openArticle(article, {
      sourcesPanel: <section>Reference material</section>,
    })
    const separator = getSideColumnSeparator()
    await act(async () => {
      await userEvent.click(page.getByRole('separator', { name: '列の幅' }))
      await userEvent.keyboard('{ArrowLeft}')
      await userEvent.click(page.getByRole('tab', { name: '資料' }))
    })

    expect(readSideColumnOutput(separator)).toEqual({
      max: '536',
      min: '340',
      savedWidth: '496',
      sideColumnWidth: 496,
      width: '496',
    })
  })

  it('shows the last sync time and a live character count in the status bar', async () => {
    const article: Article = {
      id: 'article-status-bar',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(articleDoc, 'ab\ncd')
    renderWorkspace(article, articleDoc, {
      syncedAt: new Date(2026, 0, 15, 2, 14).getTime(),
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    const readStatusItems = () => {
      const items = Array.from(
        host?.querySelector('footer')?.children ?? [],
        (item) => item.textContent,
      )
      return items.slice(0, items.indexOf(''))
    }

    await vi.waitFor(() => {
      expect(readStatusItems()).toEqual([
        '端末に保存済み · 同期済み 02:14',
        '4 字',
      ])
    })
    act(() => {
      setBody(articleDoc, 'abcdefg')
    })

    expect(readStatusItems()).toEqual([
      '端末に保存済み · 同期済み 02:14',
      '7 字',
    ])
  })

  it('opens an article, edits and reorders its body, undoes the move, and returns to the list', async () => {
    const article: Article = {
      id: 'article-a',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    const body = getBody(articleDoc)
    const initialBody =
      '# First section\n\nFirst paragraph.\n\n# Second section\n\nSecond paragraph.\n'
    setBody(articleDoc, initialBody)
    renderWorkspace(article, articleDoc)

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    const editor = host?.querySelector<HTMLElement>('.cm-content')
    const firstLine = host?.querySelector<HTMLElement>('.cm-line')
    if (!editor || !firstLine)
      throw new Error('The article editor did not open')

    await act(async () => {
      await userEvent.click(firstLine)
      await userEvent.keyboard('{Home}')
      await userEvent.keyboard('{ArrowRight}{ArrowRight}')
      await userEvent.type(editor, 'Updated ')
      await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}')
    })
    const bodyAfterMove = body.toJSON()

    const modifier = modifierKey()
    await act(async () => {
      await userEvent.keyboard(`{${modifier}>}z{/${modifier}}`)
    })

    const editedBody = initialBody.replace(
      '# First section',
      '# Updated First section',
    )
    const bodyAfterUndo = body.toJSON()
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: 'blog-writer' }))
    })

    const readScreenOutput = () => ({
      bodyAfterMove,
      bodyAfterUndo,
      listTitle: host?.querySelector('li button')?.textContent,
      editorCount: host?.querySelectorAll('.cm-content').length,
    })
    expect(readScreenOutput()).toEqual({
      bodyAfterMove:
        '# Second section\n\nSecond paragraph.\n\n# Updated First section\n\nFirst paragraph.\n',
      bodyAfterUndo: editedBody,
      listTitle: article.title,
      editorCount: 0,
    })
  })

  it('saves a changed title and shows it in the article list', async () => {
    const article: Article = {
      id: 'article-b',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(articleDoc, '# Starting point\n')
    renderWorkspace(article, articleDoc)

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    const renamedTitle = 'A more useful article'
    await act(async () => {
      const titleInput = page.getByRole('textbox', { name: 'タイトル' })
      await userEvent.clear(titleInput)
      await userEvent.type(titleInput, renamedTitle)
      await userEvent.click(page.getByRole('button', { name: 'blog-writer' }))
    })

    const readScreenOutput = () => ({
      listTitle: host?.querySelector('li button')?.textContent,
      editorCount: host?.querySelectorAll('.cm-content').length,
    })
    expect(readScreenOutput()).toEqual({
      listTitle: renamedTitle,
      editorCount: 0,
    })
  })

  it('creates extensions once and reports editor mount and unmount', async () => {
    const article: Article = {
      id: 'article-c',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(articleDoc, '# Starting point\n')
    let editorExtensionCalls = 0
    const viewChanges: boolean[] = []
    renderWorkspace(article, articleDoc, {
      editorExtensions: () => {
        editorExtensionCalls += 1
        return []
      },
      onViewChange: (view) => {
        viewChanges.push(view !== null)
      },
    })

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: 'blog-writer' }))
    })

    const readIntegrationOutput = () => ({
      editorExtensionCalls,
      viewChanges,
      editorCount: host?.querySelectorAll('.cm-content').length,
    })
    expect(readIntegrationOutput()).toEqual({
      editorExtensionCalls: 1,
      viewChanges: [true, false, true, false],
      editorCount: 0,
    })
  })

  it('stores a pasted image and writes its source into the article body', async () => {
    const article: Article = {
      id: 'article-image',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(articleDoc, 'Intro')
    renderWorkspace(article, articleDoc)
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    const src = '/api/images/sample.webp?w=4&h=2'
    const fetcher = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json({ src })),
    )
    vi.stubGlobal('fetch', fetcher)

    const transfer = new DataTransfer()
    transfer.items.add(
      new File(['image bytes'], 'sample.png', { type: 'image/png' }),
    )
    const paste = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(paste, 'clipboardData', { value: transfer })
    await act(async () => {
      host?.querySelector('.cm-content')?.dispatchEvent(paste)
      await vi.waitUntil(() => getBody(articleDoc).toJSON() !== 'Intro')
    })

    const readOutcome = () => ({
      body: getBody(articleDoc).toJSON(),
      requests: fetcher.mock.calls.map(([url]) => url),
    })
    expect(readOutcome()).toEqual({
      body: `![](${src})Intro`,
      requests: ['/api/images'],
    })
  })

  it('keeps one focused editor and its selection through tab and viewport changes', async () => {
    const article: Article = {
      id: 'article-d',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(
      articleDoc,
      `# First section

First paragraph.
`,
    )
    let currentView: EditorView | null = null
    renderWorkspace(article, articleDoc, {
      onViewChange: (view) => {
        if (view) currentView = view
      },
    })

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    const initialEditor = host?.querySelector('.cm-content')
    const initialView = currentView as EditorView | null
    if (!initialEditor || !initialView)
      throw new Error('The article editor did not mount')
    initialView.dispatch({ selection: EditorSelection.cursor(5) })
    initialView.focus()

    await act(async () => {
      await page.viewport(375, 812)
    })
    await waitForSeparatorCount(0)
    const mobileEditor = host?.querySelector('.cm-content')
    const mobileView = currentView as EditorView | null
    const mobileSelection = mobileView?.state.selection.main.head
    const mobileHasFocus = mobileView?.hasFocus

    await act(async () => {
      await page.viewport(1280, 800)
    })
    await waitForSeparatorCount(1)
    const finalView = currentView as EditorView | null

    const readResponsiveOutput = () => ({
      sameEditorAfterMobileResize: mobileEditor === initialEditor,
      sameEditorAfterDesktopResize:
        host?.querySelector('.cm-content') === initialEditor,
      sameViewAfterResize:
        mobileView === initialView && finalView === initialView,
      selection: finalView?.state.selection.main.head,
      retainedFocus: finalView?.hasFocus,
      mobileSelection,
      mobileHasFocus,
    })
    expect(readResponsiveOutput()).toEqual({
      sameEditorAfterMobileResize: true,
      sameEditorAfterDesktopResize: true,
      sameViewAfterResize: true,
      selection: 5,
      retainedFocus: true,
      mobileSelection: 5,
      mobileHasFocus: true,
    })
  })

  it('shows the outline, the article, and the selected side tab on desktop', async () => {
    await page.viewport(1280, 800)
    const article: Article = {
      id: 'article-desktop-panels',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(articleDoc, '# First section\n\nFirst paragraph.\n')
    addMemo(articleDoc, {
      id: 'memo-active',
      text: 'An active note',
      order: 0,
    })._unsafeUnwrap()
    addMemo(articleDoc, {
      id: 'memo-deleted',
      text: 'A deleted note',
      order: 1,
    })._unsafeUnwrap()
    dismissMemo(articleDoc, 'memo-deleted')._unsafeUnwrap()
    renderWorkspace(article, articleDoc, {
      sourcesPanel: (
        <section aria-label="Reference sources">Reference material</section>
      ),
    })

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })

    const widthOf = (selector: string) =>
      host?.querySelector<HTMLElement>(selector)?.getBoundingClientRect()
        .width ?? 0
    const readPanels = () => ({
      outlineVisible: widthOf('[aria-label="Article outline"]') > 0,
      memoVisible: widthOf('section[aria-label="メモ"]') > 0,
      sourcesVisible: widthOf('[aria-label="Reference sources"]') > 0,
      bodyVisible: widthOf('.cm-content') > 0,
      tabs: [...(host?.querySelectorAll('[role="tab"]') ?? [])].map(
        (tab) => tab.textContent,
      ),
    })
    const initialPanels = readPanels()
    await act(async () => {
      await userEvent.click(page.getByRole('tab', { name: '資料' }))
    })
    // Base UI hides the previous panel on a later animation frame.
    await vi.waitFor(() => {
      if (widthOf('section[aria-label="メモ"]') > 0)
        throw new Error('The memo panel was not hidden')
    })

    const readDesktopPanelOutput = () => ({
      initialPanels,
      panelsWithSources: readPanels(),
    })
    expect(readDesktopPanelOutput()).toEqual({
      initialPanels: {
        outlineVisible: true,
        memoVisible: true,
        sourcesVisible: false,
        bodyVisible: true,
        tabs: ['メモ 1', '資料'],
      },
      panelsWithSources: {
        outlineVisible: true,
        memoVisible: false,
        sourcesVisible: true,
        bodyVisible: true,
        tabs: ['メモ 1', '資料'],
      },
    })
  })

  it('keeps desktop memo controls fixed while the memo body scrolls', async () => {
    await page.viewport(1280, 800)
    const article = createArticle('article-memo-body-scroll')
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(articleDoc, '# Section\n\nArticle body.\n')
    const body = Array.from(
      { length: 50 },
      (_, index) =>
        `Memo paragraph ${String(index + 1)} with supporting detail.`,
    ).join('\n\n')
    addMemo(articleDoc, {
      id: 'memo-scroll',
      text: `A research note\n\n${body}`,
      order: 0,
    })._unsafeUnwrap()
    renderWorkspace(article, articleDoc)
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
      await userEvent.click(page.getByRole('tab', { name: 'メモ' }))
      await userEvent.click(
        page.getByRole('button', { name: 'メモを開く: A research note' }),
      )
    })

    const detail = host?.querySelector<HTMLElement>('[aria-label="メモの詳細"]')
    const detailHeader = detail?.querySelector('header')
    const bodyScroller = detail?.querySelector<HTMLElement>('.cm-scroller')
    const sideColumn = detail?.closest<HTMLElement>('aside')
    const tabs = sideColumn?.querySelector<HTMLElement>('[role="tablist"]')
    if (!detail || !detailHeader || !bodyScroller || !sideColumn || !tabs)
      throw new Error('The desktop memo detail layout is missing')
    const before = {
      detailHeaderTop: Math.round(detailHeader.getBoundingClientRect().top),
      tabsTop: Math.round(tabs.getBoundingClientRect().top),
    }
    bodyScroller.scrollTop = bodyScroller.scrollHeight

    const readDesktopMemoScrollOutput = () => ({
      bodyScrolls: bodyScroller.scrollHeight > bodyScroller.clientHeight,
      bodyWasScrolled: bodyScroller.scrollTop > 0,
      detailHeaderStayedVisible:
        Math.round(detailHeader.getBoundingClientRect().top) ===
        before.detailHeaderTop,
      tabsStayedVisible:
        Math.round(tabs.getBoundingClientRect().top) === before.tabsTop,
      sideColumnScrollTop: sideColumn.scrollTop,
    })
    expect(readDesktopMemoScrollOutput()).toEqual({
      bodyScrolls: true,
      bodyWasScrolled: true,
      detailHeaderStayedVisible: true,
      tabsStayedVisible: true,
      sideColumnScrollTop: 0,
    })
  })

  it('keeps the memo list in the stacked page flow below 1024 pixels', async () => {
    await page.viewport(900, 800)
    const article = createArticle('article-stacked-memo-list')
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(articleDoc, '# Section\n\nArticle body.\n')
    Array.from({ length: 30 }, (_, index) => {
      addMemo(articleDoc, {
        id: `memo-${String(index + 1)}`,
        text: `A short note ${String(index + 1)}`,
        order: index,
      })._unsafeUnwrap()
    })
    renderWorkspace(article, articleDoc)
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })

    const main = host?.querySelector<HTMLElement>('main')
    const sideColumn = host?.querySelector<HTMLElement>('aside')
    const rows = host?.querySelectorAll(
      '[aria-label="メモ一覧"] [data-memo-open]',
    )
    const scrollRoot = document.scrollingElement
    if (!main || !sideColumn || !rows || !scrollRoot)
      throw new Error('The stacked memo layout is missing')
    scrollRoot.scrollTop = scrollRoot.scrollHeight
    const lastRow = rows.item(rows.length - 1)
    const readStackedMemoListOutput = () => ({
      bodyAboveSideColumn:
        Math.round(main.getBoundingClientRect().bottom) <=
        Math.round(sideColumn.getBoundingClientRect().top),
      rowCount: rows.length,
      pageScrolls: scrollRoot.scrollHeight > scrollRoot.clientHeight,
      lastRowVisible:
        lastRow.getBoundingClientRect().bottom <= window.innerHeight,
    })
    expect(readStackedMemoListOutput()).toEqual({
      bodyAboveSideColumn: true,
      rowCount: 30,
      pageScrolls: true,
      lastRowVisible: true,
    })
  })

  it('counts the sources on the sources tab as they are added', async () => {
    await page.viewport(1280, 800)
    const article: Article = {
      id: 'article-source-count',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(articleDoc, '# First section\n')
    renderWorkspace(article, articleDoc, {
      sourcesPanel: <section>Reference material</section>,
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    const readSourcesTab = () =>
      [...(host?.querySelectorAll('[role="tab"]') ?? [])].at(-1)?.textContent
    const withoutSources = readSourcesTab()
    act(() => {
      addSource(articleDoc, {
        id: 'source-a',
        kind: 'pasted',
        title: 'A reference',
        url: null,
        fileName: null,
        checkedAt: null,
      })._unsafeUnwrap()
    })

    const readResult = () => ({ withoutSources, added: readSourcesTab() })
    expect(readResult()).toEqual({ withoutSources: '資料', added: '資料 1' })
  })

  it('keeps a long desktop outline within a scrollable left column', async () => {
    await page.viewport(1280, 800)
    const article: Article = {
      id: 'article-long-outline',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(
      articleDoc,
      Array.from(
        { length: 30 },
        (_, index) => `## Section ${String(index + 1)}

Details.`,
      ).join(`

`),
    )
    renderWorkspace(article, articleDoc)

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })

    const sidebar = host?.querySelector<HTMLElement>('nav[aria-label="構成"]')
    const readLongOutlineOutput = () => ({
      overflowY: sidebar ? getComputedStyle(sidebar).overflowY : null,
      contentExceedsVisibleHeight:
        sidebar !== null && sidebar !== undefined
          ? sidebar.scrollHeight > sidebar.clientHeight
          : false,
      bodyVisible:
        (host?.querySelector('.cm-content')?.getBoundingClientRect().width ??
          0) > 0,
    })
    expect(readLongOutlineOutput()).toEqual({
      overflowY: 'auto',
      contentExceedsVisibleHeight: true,
      bodyVisible: true,
    })
  })

  it('keeps a long tablet outline above the article body', async () => {
    await page.viewport(900, 800)
    const article: Article = {
      id: 'article-tablet-outline',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(
      articleDoc,
      Array.from(
        { length: 30 },
        (_, index) => `## Section ${String(index + 1)}

Details.`,
      ).join(`

`),
    )
    renderWorkspace(article, articleDoc)

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })

    const sidebar = host?.querySelector<HTMLElement>('nav[aria-label="構成"]')
    const body = host?.querySelector<HTMLElement>('main')
    const readTabletLayoutOutput = () => ({
      overflowY: sidebar ? getComputedStyle(sidebar).overflowY : null,
      bodyStartsAfterSidebarContent:
        sidebar !== null &&
        sidebar !== undefined &&
        body !== null &&
        body !== undefined
          ? body.getBoundingClientRect().top >=
            sidebar.getBoundingClientRect().top + sidebar.scrollHeight
          : false,
    })
    expect(readTabletLayoutOutput()).toEqual({
      overflowY: 'visible',
      bodyStartsAfterSidebarContent: true,
    })
  })

  it('shows the article panel after widening from the mobile outline screen', async () => {
    await page.viewport(375, 812)
    const article: Article = {
      id: 'article-mobile-resize',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(
      articleDoc,
      `# First section

First paragraph.
`,
    )
    renderWorkspace(article, articleDoc)

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    await act(async () => {
      await userEvent.click(
        page
          .getByRole('toolbar', { name: '入力補助' })
          .getByRole('button', { name: '構成' }),
      )
    })
    const editor = host?.querySelector('.cm-content')
    const readTabs = () =>
      [...(host?.querySelectorAll('[role="tab"]') ?? [])].map(
        (tab) => tab.textContent,
      )
    const mobileScreenTitle = host?.querySelector('header h2')?.textContent

    await act(async () => {
      await page.viewport(1280, 800)
    })
    await waitForSeparatorCount(1)
    const desktopBodyVisible =
      (host?.querySelector('.cm-content')?.getBoundingClientRect().width ?? 0) >
      0
    const desktopOutlineVisible =
      (host
        ?.querySelector('[aria-label="Article outline"]')
        ?.getBoundingClientRect().width ?? 0) > 0
    const desktopTabs = readTabs()

    await act(async () => {
      await page.viewport(375, 812)
    })
    await waitForSeparatorCount(0)
    const readResizeOutput = () => ({
      mobileScreenTitle,
      desktopBodyVisible,
      desktopOutlineVisible,
      desktopTabs,
      mobileTabs: readTabs(),
      editorRetained: host?.querySelector('.cm-content') === editor,
    })
    expect(readResizeOutput()).toEqual({
      mobileScreenTitle: '構成',
      desktopBodyVisible: true,
      desktopOutlineVisible: true,
      desktopTabs: ['メモ'],
      mobileTabs: [],
      editorRetained: true,
    })
  })

  it('moves and undoes a section from the desktop outline', async () => {
    await page.viewport(1280, 800)
    const article: Article = {
      id: 'article-e',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    const initialBody =
      '# First section\n\nFirst paragraph.\n\n# Second section\n\nSecond paragraph.\n'
    setBody(articleDoc, initialBody)
    renderWorkspace(article, articleDoc)

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    const outline = host?.querySelector('[aria-label="Article outline"]')
    const moveButton = outline?.querySelector<HTMLButtonElement>(
      'button[aria-label="Move Second section"]',
    )
    if (!outline || !moveButton)
      throw new Error('The desktop article outline did not render')
    await act(async () => {
      await userEvent.click(moveButton)
      await userEvent.click(page.getByRole('menuitem', { name: 'Move up' }))
    })
    const bodyAfterOutlineMove = getBody(articleDoc).toJSON()
    const editor = host?.querySelector<HTMLElement>('.cm-content')
    if (!editor) throw new Error('The article editor did not render')
    const modifier = modifierKey()
    await act(async () => {
      await userEvent.click(editor)
      await userEvent.keyboard(`{${modifier}>}z{/${modifier}}`)
    })

    const readOutlineHistoryOutput = () => ({
      outlineRendered: outline.isConnected,
      bodyAfterOutlineMove,
      bodyAfterUndo: getBody(articleDoc).toJSON(),
    })
    expect(readOutlineHistoryOutput()).toEqual({
      outlineRendered: true,
      bodyAfterOutlineMove:
        '# Second section\n\nSecond paragraph.\n\n# First section\n\nFirst paragraph.\n',
      bodyAfterUndo: initialBody,
    })
  })

  it('repairs an offline deletion when a remote move reaches the open editor', async () => {
    const article: Article = {
      id: 'article-h',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const baseline = new Y.Doc()
    baseline.clientID = 71
    const initialBody = '## Cedar\na1\n## Fjord\nmaple maple\n## Vista\nz9\n'
    setBody(baseline, initialBody)

    const offlineEditor = new Y.Doc()
    offlineEditor.clientID = 73
    Y.applyUpdate(offlineEditor, Y.encodeStateAsUpdate(baseline))
    const offlineBody = getBody(offlineEditor)
    offlineBody.insert(offlineBody.toJSON().indexOf('maple') + 5, 'xy')
    offlineBody.delete(offlineBody.toJSON().lastIndexOf('ple'), 3)

    const mover = new Y.Doc()
    mover.clientID = 72
    Y.applyUpdate(mover, Y.encodeStateAsUpdate(baseline))
    moveBlock(mover, {
      from: initialBody.indexOf('## Fjord\n'),
      destination: initialBody.length,
    })._unsafeUnwrap()
    const moveUpdate = Y.encodeStateAsUpdate(
      mover,
      Y.encodeStateVector(baseline),
    )
    doc = offlineEditor
    renderWorkspace(article, offlineEditor)

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    act(() => {
      Y.applyUpdate(offlineEditor, moveUpdate, 'remote-move')
    })

    const readMoveRepairOutput = () => ({
      body: getBody(offlineEditor).toJSON(),
      acknowledgements: offlineEditor.getMap('move-acks').size,
    })
    expect(readMoveRepairOutput()).toEqual({
      body: '## Cedar\na1\nxy## Vista\nz9\n\n## Fjord\nmaple ma\n',
      acknowledgements: 1,
    })
    baseline.destroy()
    mover.destroy()
  })

  it('opens mobile memo, sources, and outline from the toolbar and returns to the article', async () => {
    await page.viewport(320, 812)
    const article: Article = {
      id: 'article-f',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(articleDoc, '# First section\n\nFirst paragraph.\n')
    renderWorkspace(article, articleDoc, {
      sourcesPanel: (
        <section>
          <h2>保存済み資料</h2>
          <p>資料本文</p>
        </section>
      ),
    })
    const toolbarButton = (name: string) =>
      page
        .getByRole('toolbar', { name: '入力補助' })
        .getByRole('button', { name })
    const readScreen = () => ({
      title: host?.querySelector('header h2')?.textContent ?? 'article',
      toolbar: host?.querySelector('[role="toolbar"]') !== null,
    })
    const readToolbar = () => {
      const toolbar = host?.querySelector<HTMLElement>('[role="toolbar"]')
      if (!toolbar) throw new Error('The mobile toolbar did not render')
      const buttons = [...toolbar.querySelectorAll('button')]
      return {
        actions: buttons.map(
          (button) => button.getAttribute('aria-label') ?? button.textContent,
        ),
        fits:
          Math.max(
            ...buttons.map((button) => button.getBoundingClientRect().right),
          ) <= toolbar.getBoundingClientRect().right,
      }
    }

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    const editor = host?.querySelector('.cm-content')
    const toolbar = readToolbar()
    const hasMoreMenu = host?.querySelector('[aria-label="その他"]') !== null
    const hasActionMenu =
      host?.querySelector('[aria-label="記事の操作"]') !== null
    const hasPublishAction = [
      ...(host?.querySelectorAll('header button') ?? []),
    ].some((button) => button.textContent.trim() === '公開')
    await act(async () => {
      await userEvent.click(toolbarButton('メモ'))
    })
    const memoScreen = readScreen()
    await act(async () => {
      await userEvent.type(
        page.getByRole('textbox', { name: 'メモを足す' }),
        'A useful note',
      )
      await userEvent.keyboard('{Enter}')
      await userEvent.click(page.getByRole('button', { name: '閉じる' }))
    })
    const screenAfterClose = readScreen()
    await act(async () => {
      await userEvent.click(toolbarButton('構成'))
    })
    const outlineScreen = readScreen()
    await act(async () => {
      await userEvent.click(
        page.getByRole('option', { name: /First section/u }),
      )
    })
    const articleVisible =
      (host?.querySelector('.cm-content')?.getBoundingClientRect().width ?? 0) >
      0
    await act(async () => {
      await userEvent.click(toolbarButton('資料'))
    })
    const sourcesScreen = {
      title: readScreen().title,
      contentVisible: [...(host?.querySelectorAll('h2') ?? [])].some(
        (heading) =>
          heading.textContent === '保存済み資料' &&
          heading.closest('[hidden]') === null,
      ),
      toolbar: readScreen().toolbar,
    }
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '閉じる' }))
    })
    const articleAfterSources = readScreen()

    const readMobileScreensOutput = () => ({
      editorRetained: host?.querySelector('.cm-content') === editor,
      memoCount: listMemos(articleDoc).length,
      toolbar,
      hasMoreMenu,
      hasActionMenu,
      hasPublishAction,
      memoScreen,
      screenAfterClose,
      outlineScreen,
      screenAfterHeading: readScreen(),
      articleVisible,
      sourcesScreen,
      articleAfterSources,
    })
    expect(readMobileScreensOutput()).toEqual({
      editorRetained: true,
      memoCount: 1,
      toolbar: {
        actions: ['メモ', '資料', '構成', '移動', '取り消す', 'やり直す'],
        fits: true,
      },
      hasMoreMenu: false,
      hasActionMenu: true,
      hasPublishAction: false,
      memoScreen: { title: 'メモ', toolbar: false },
      screenAfterClose: { title: 'article', toolbar: true },
      outlineScreen: { title: '構成', toolbar: true },
      screenAfterHeading: { title: 'article', toolbar: true },
      articleVisible: true,
      sourcesScreen: { title: '資料', contentVisible: true, toolbar: false },
      articleAfterSources: { title: 'article', toolbar: true },
    })
  })

  it('opens publishing from the mobile header action when a destination is available', async () => {
    await page.viewport(375, 812)
    const article: Article = {
      id: 'article-mobile-export',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(articleDoc, '# Starting point\n')
    renderWorkspace(article, articleDoc, {
      publish: {
        active: false,
        available: true,
        onClose: () => {},
        onOpen: () => {},
        screen: () => <div data-testid="publish-screen">Publish screen</div>,
      },
    })

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '公開' }))
    })

    const readOutput = () => {
      const publishScreen = host?.querySelector(
        '[data-testid="publish-screen"]',
      )
      const editor = host?.querySelector('.cm-content')
      return {
        publishScreen: {
          text: publishScreen?.textContent ?? null,
          visible:
            publishScreen != null && publishScreen.closest('[hidden]') === null,
        },
        hasActionMenu:
          host?.querySelector('[aria-label="記事の操作"]') !== null,
        editor: {
          present: editor != null,
          hidden: editor != null && editor.closest('[hidden]') !== null,
        },
      }
    }
    expect(readOutput()).toEqual({
      publishScreen: { text: 'Publish screen', visible: true },
      hasActionMenu: true,
      editor: { present: true, hidden: true },
    })
  })

  it('moves the block at the cursor, undoes, and redoes it from the mobile toolbar', async () => {
    await page.viewport(375, 812)
    const article: Article = {
      id: 'article-mobile-move',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    const tableSource = '| Column | Value |\n| --- | --- |\n| Sample | one |\n'
    const initialBody = `First paragraph.\n\n${tableSource}\nLast paragraph.\n`
    setBody(articleDoc, initialBody)
    let currentView: EditorView | null = null
    renderWorkspace(article, articleDoc, {
      onViewChange: (view) => {
        if (view) currentView = view
      },
    })
    const toolbarButton = (name: string) =>
      page
        .getByRole('toolbar', { name: '入力補助' })
        .getByRole('button', { name })

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    const view = currentView as EditorView | null
    if (!view) throw new Error('The article editor did not mount')
    await vi.waitUntil(() => host?.querySelector('table') !== null)
    const table = host?.querySelector('table')
    if (!table) throw new Error('The rendered table did not mount')
    await act(async () => {
      await userEvent.click(table)
    })
    const selectedTablePosition = view.state.selection.main.head
    await act(async () => {
      await userEvent.click(toolbarButton('移動'))
    })
    await act(async () => {
      await userEvent.click(page.getByRole('menuitem', { name: 'Move up' }))
    })
    const movedBody = getBody(articleDoc).toJSON()
    await act(async () => {
      await userEvent.click(toolbarButton('取り消す'))
    })
    const undoneBody = getBody(articleDoc).toJSON()
    await act(async () => {
      await userEvent.click(toolbarButton('やり直す'))
    })

    const readToolbarOutput = () => ({
      selectedTablePosition,
      movedBody,
      undoneBody,
      redoneBody: getBody(articleDoc).toJSON(),
    })
    expect(readToolbarOutput()).toEqual({
      selectedTablePosition: initialBody.indexOf(tableSource),
      movedBody: `${tableSource}\nFirst paragraph.\n\nLast paragraph.\n`,
      undoneBody: initialBody,
      redoneBody: `${tableSource}\nFirst paragraph.\n\nLast paragraph.\n`,
    })
  })

  it('recomputes the mobile move destination after a remote body edit while the menu is open', async () => {
    await page.viewport(375, 812)
    const article = createArticle('article-mobile-move-remote-edit')
    const initialBody = 'A\n\nBBBBBB\n\nC\n'
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(articleDoc, initialBody)
    let currentView: EditorView | null = null
    renderWorkspace(article, articleDoc, {
      onViewChange: (view) => {
        if (view) currentView = view
      },
    })
    const toolbarButton = (name: string) =>
      page
        .getByRole('toolbar', { name: '入力補助' })
        .getByRole('button', { name })

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    const view = currentView as EditorView | null
    if (!view) throw new Error('The article editor did not mount')
    view.dispatch({ selection: EditorSelection.cursor(1) })
    await act(async () => {
      await userEvent.click(toolbarButton('移動'))
    })
    const menuItemsBeforeEdit = [
      ...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
    ].map((item) => ({ label: item.textContent, disabled: item.disabled }))

    const peer = new Y.Doc()
    additionalDocs.push(peer)
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(articleDoc))
    const peerBody = getBody(peer)
    const replacedFrom = initialBody.indexOf('BBBBBB')
    peerBody.delete(replacedFrom, 'BBBBBB'.length)
    peerBody.insert(
      replacedFrom,
      'Replacement block one is longer\n\nReplacement block two is longer',
    )
    await act(async () => {
      Y.applyUpdate(
        articleDoc,
        Y.encodeStateAsUpdate(peer, Y.encodeStateVector(articleDoc)),
        'remote',
      )
      await Promise.resolve()
    })
    const menuWasOpenAfterEdit =
      document.querySelector('[role="menu"]') !== null

    await act(async () => {
      await userEvent.click(page.getByRole('menuitem', { name: 'Move down' }))
    })

    const readOutput = () => ({
      menuItemsBeforeEdit,
      body: getBody(articleDoc).toJSON(),
      editor: view.state.doc.toString(),
      menuWasOpenAfterEdit,
    })
    expect(readOutput()).toEqual({
      menuItemsBeforeEdit: [
        { label: 'Move up', disabled: true },
        { label: 'Move down', disabled: false },
      ],
      body: 'Replacement block one is longer\n\nA\n\nReplacement block two is longer\n\nC\n',
      editor:
        'Replacement block one is longer\n\nA\n\nReplacement block two is longer\n\nC\n',
      menuWasOpenAfterEdit: true,
    })
  })

  it('shows Make child only for headings and disables it on the first heading in the mobile toolbar', async () => {
    await page.viewport(375, 812)
    const article = createArticle('article-mobile-make-child')
    const markdownText =
      '# Alpha\n\nAlpha section.\n\n# Beta\n\nBeta section.\n'
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(articleDoc, markdownText)
    let currentView: EditorView | null = null
    renderWorkspace(article, articleDoc, {
      onViewChange: (view) => {
        if (view) currentView = view
      },
    })
    const toolbarButton = () =>
      page
        .getByRole('toolbar', { name: '入力補助' })
        .getByRole('button', { name: '移動' })
    const readMenuItems = () =>
      [
        ...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
      ].map((item) => ({ label: item.textContent, disabled: item.disabled }))

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    const view = currentView as EditorView | null
    if (!view) throw new Error('The article editor did not mount')

    view.dispatch({ selection: EditorSelection.cursor(1) })
    await act(async () => {
      await userEvent.click(toolbarButton())
    })
    const firstHeadingMenuItems = readMenuItems()
    await act(async () => {
      await userEvent.click(toolbarButton())
    })

    view.dispatch({
      selection: EditorSelection.cursor(markdownText.indexOf('Alpha section')),
    })
    await act(async () => {
      await userEvent.click(toolbarButton())
    })
    const paragraphMenuItems = readMenuItems()
    await act(async () => {
      await userEvent.click(toolbarButton())
    })

    view.dispatch({
      selection: EditorSelection.cursor(markdownText.indexOf('# Beta') + 1),
    })
    await act(async () => {
      await userEvent.click(toolbarButton())
    })
    const betaHeadingMenuItems = readMenuItems()

    const readMenuOutput = () => ({
      firstHeadingMenuItems,
      paragraphMenuItems,
      betaHeadingMenuItems,
    })
    expect(readMenuOutput()).toEqual({
      firstHeadingMenuItems: [
        { label: 'Move up', disabled: true },
        { label: 'Move down', disabled: false },
        { label: 'Make child', disabled: true },
      ],
      paragraphMenuItems: [
        { label: 'Move up', disabled: false },
        { label: 'Move down', disabled: false },
      ],
      betaHeadingMenuItems: [
        { label: 'Move up', disabled: false },
        { label: 'Move down', disabled: true },
        { label: 'Make child', disabled: false },
      ],
    })
  })

  it('fits the mobile editor to the visible area while the on-screen keyboard is open', async () => {
    await page.viewport(375, 812)
    const visualViewport = Object.assign(new EventTarget(), {
      offsetTop: 0,
      height: 812,
    })
    vi.stubGlobal('visualViewport', visualViewport)
    const article: Article = {
      id: 'article-mobile-keyboard',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    doc = new Y.Doc()
    renderWorkspace(article, doc)
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    const resizeVisualViewport = (offsetTop: number, height: number) => {
      act(() => {
        Object.assign(visualViewport, { offsetTop, height })
        visualViewport.dispatchEvent(new Event('resize'))
      })
      const editorRoot = page
        .getByRole('toolbar', { name: '入力補助' })
        .element().parentElement
      return { top: editorRoot?.style.top, height: editorRoot?.style.height }
    }

    const readAreas = () => ({
      keyboardOpen: resizeVisualViewport(120, 400),
      keyboardClosed: resizeVisualViewport(0, 812),
    })
    expect(readAreas()).toEqual({
      keyboardOpen: { top: '120px', height: '400px' },
      keyboardClosed: { top: '', height: '' },
    })
  })

  it('passes article context and renders source material', async () => {
    const article: Article = {
      id: 'article-g',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(articleDoc, '# Starting point\n')
    let capturedArticleId: string | undefined
    let extensionDoc: Y.Doc | undefined
    let extensionHistory: unknown
    let contextHistory: unknown
    renderWorkspace(article, articleDoc, {
      editorExtensions: ({ doc: extensionDocument, history }) => {
        extensionDoc = extensionDocument
        extensionHistory = history
        return []
      },
      articleNotice: ({ articleId, history }) => {
        capturedArticleId = articleId
        contextHistory = history
        return null
      },
      sourcesPanel: <div data-testid="source-material">Source material</div>,
    })

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    const renderedIntegrations = {
      articleId: capturedArticleId,
      sameDocument: extensionDoc === articleDoc,
      sameHistory: extensionHistory === contextHistory,
      sourceMaterial: host?.querySelector('[data-testid="source-material"]')
        ?.textContent,
    }

    const readInjectedOutput = () => ({
      ...renderedIntegrations,
    })
    expect(readInjectedOutput()).toEqual({
      articleId: article.id,
      sameDocument: true,
      sameHistory: true,
      sourceMaterial: 'Source material',
    })
  })

  it('shares move errors with the outline and clears them after reopening', async () => {
    const article: Article = {
      id: 'article-move-error',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    const initialBody = `# Starting point
`
    setBody(articleDoc, initialBody)
    let attemptInvalidMove: (() => string) | undefined
    renderWorkspace(article, articleDoc, {
      articleNotice: ({ history, view }) => {
        if (!view) return null
        attemptInvalidMove = () =>
          history
            .move({ from: initialBody.length, destination: 0 }, view)
            .match(
              () => 'moved',
              (error) => error.message,
            )
        return null
      },
    })

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    const initialOutlineError =
      host?.querySelector('[aria-label="Article outline"] [role="alert"]')
        ?.textContent ?? null
    let invalidMoveResult: string | undefined
    act(() => {
      invalidMoveResult = attemptInvalidMove?.()
    })
    const outlineErrorAfterMove =
      host?.querySelector('[aria-label="Article outline"] [role="alert"]')
        ?.textContent ?? null

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: 'blog-writer' }))
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    const outlineErrorAfterReopen =
      host?.querySelector('[aria-label="Article outline"] [role="alert"]')
        ?.textContent ?? null

    const readMoveErrorOutput = () => ({
      initialOutlineError,
      invalidMoveResult,
      outlineErrorAfterMove,
      outlineErrorAfterReopen,
    })
    expect(readMoveErrorOutput()).toEqual({
      initialOutlineError: null,
      invalidMoveResult: 'No Markdown block at position',
      outlineErrorAfterMove: 'この位置には移動できません。',
      outlineErrorAfterReopen: null,
    })
  })

  it('moves to the memo input with the memo shortcut from another tab', async () => {
    const article: Article = {
      id: 'article-memo-shortcut',
      title: 'A fresh draft',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    renderWorkspace(article, articleDoc)
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    const modifier = modifierKey()

    await act(async () => {
      await userEvent.keyboard(`{${modifier}>}{Shift>}M{/Shift}{/${modifier}}`)
    })

    const readShortcutOutput = () => ({
      tabAfterShortcut: host?.querySelector(
        '[role="tab"][aria-selected="true"]',
      )?.textContent,
      focusedElementId: document.activeElement?.id,
    })
    expect(readShortcutOutput()).toEqual({
      tabAfterShortcut: 'メモ',
      focusedElementId: 'new-memo',
    })
  })

  it('switches to outline mode and back with the outline mode shortcut', async () => {
    const article: Article = {
      id: 'article-outline-mode',
      title: 'A fresh draft',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(articleDoc, '# First\n\nParagraph\n')
    renderWorkspace(article, articleDoc)
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    await vi.waitFor(() => {
      expect(host?.querySelector('.cm-content')).not.toBeNull()
    })
    const modifier = modifierKey()
    const shortcut = async () => {
      await act(async () => {
        await userEvent.keyboard(
          `{${modifier}>}{Shift>}O{/Shift}{/${modifier}}`,
        )
      })
    }
    const readScreen = () => {
      const input = host?.querySelector<HTMLInputElement>(
        'input[aria-label="見出しを編集"]',
      )
      return {
        articleHidden: host?.querySelector('main')?.hidden,
        editing: input?.value,
        inputFocused: input !== undefined && document.activeElement === input,
      }
    }

    const before = readScreen()
    await shortcut()
    const writing = readScreen()
    // Sent from inside the heading input, the shortcut must not also reach the window listener.
    await shortcut()
    const readResult = () => ({ before, writing, after: readScreen() })

    expect(readResult()).toEqual({
      before: { articleHidden: false, editing: undefined, inputFocused: false },
      writing: { articleHidden: true, editing: 'First', inputFocused: true },
      after: { articleHidden: false, editing: undefined, inputFocused: false },
    })
  })

  it('guides an empty article to write a memo until a memo exists', async () => {
    const article: Article = {
      id: 'article-empty',
      title: 'A fresh draft',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    renderWorkspace(article, articleDoc)

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    const emptyGuideBeforeMemo =
      host?.querySelector('article p')?.textContent ?? null

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: 'メモを書く' }))
    })
    const selectedTab = host?.querySelector(
      '[role="tab"][aria-selected="true"]',
    )?.textContent
    const focusedElementId = document.activeElement?.id
    await act(async () => {
      await userEvent.keyboard('A first thought')
      await userEvent.keyboard('{Enter}')
    })
    const emptyGuideAfterMemo =
      host?.querySelector('article p')?.textContent ?? null

    const readEmptyArticleOutput = () => ({
      emptyGuideBeforeMemo,
      selectedTab,
      focusedElementId,
      emptyGuideAfterMemo,
    })
    expect(readEmptyArticleOutput()).toEqual({
      emptyGuideBeforeMemo:
        'まずはメモに思いつくことを書き出すか、そのまま本文を書き始めます。',
      selectedTab: 'メモ',
      focusedElementId: 'new-memo',
      emptyGuideAfterMemo: null,
    })
  })

  it('hides the empty article guide once the body has text', async () => {
    const article: Article = {
      id: 'article-empty-body',
      title: 'A fresh draft',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    renderWorkspace(article, articleDoc)

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    const emptyArticleGuideBeforeTyping =
      host?.querySelector('article p')?.textContent ?? null
    const editor = host?.querySelector<HTMLElement>('.cm-content')
    if (!editor) throw new Error('The article editor did not open')
    await act(async () => {
      await userEvent.type(editor, 'A first line')
    })

    const readGuideOutput = () => ({
      emptyArticleGuideBeforeTyping,
      emptyArticleGuideAfterTyping:
        host?.querySelector('article p')?.textContent ?? null,
    })
    expect(readGuideOutput()).toEqual({
      emptyArticleGuideBeforeTyping:
        'まずはメモに思いつくことを書き出すか、そのまま本文を書き始めます。',
      emptyArticleGuideAfterTyping: null,
    })
  })

  it('opens the publish screen over the hidden editor and returns to the article', async () => {
    const article: Article = {
      id: 'article-export',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(articleDoc, '# Starting point\n')
    renderWorkspace(article, articleDoc, {
      publish: {
        active: false,
        available: true,
        onClose: () => {},
        onOpen: () => {},
        screen: ({ syncStatus, onBack }) => (
          <button onClick={onBack} type="button">
            {`Publish ${syncStatus ?? 'unknown'}`}
          </button>
        ),
      },
    })
    const readScreen = () => ({
      publishScreen:
        [...(host?.querySelectorAll('button') ?? [])].find(({ textContent }) =>
          textContent.startsWith('Publish '),
        )?.textContent ?? null,
      editorHidden:
        host?.querySelector('.cm-editor')?.closest('[hidden]') !== null,
    })

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '公開' }))
    })
    const fromHeader = readScreen()
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: /^Publish / }))
    })
    const afterBack = readScreen()

    const readPublishOutput = () => ({
      fromHeader,
      afterBack,
    })
    expect(readPublishOutput()).toEqual({
      fromHeader: { publishScreen: 'Publish synced', editorHidden: true },
      afterBack: { publishScreen: null, editorHidden: false },
    })
  })

  it('opens the file sync dialog above the visible editor', async () => {
    const article: Article = {
      id: 'article-sync-dialog',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(articleDoc, '# Starting point\n')
    renderWorkspace(article, articleDoc, {
      articleNotice: ({ openFileSyncDialog }) => (
        <button onClick={openFileSyncDialog} type="button">
          Compare file
        </button>
      ),
      fileSync: {
        configurationError: undefined,
        dialog: ({ closeFileSyncDialog }) => (
          <button onClick={closeFileSyncDialog} type="button">
            Close sync dialog
          </button>
        ),
        enabled: true,
      },
    })

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: 'Compare file' }))
    })
    const openOutput = {
      editorVisible:
        host?.querySelector('.cm-editor')?.closest('[hidden]') === null,
      routeStayedOnArticle: host?.querySelector('.cm-editor') !== null,
      dialogTitle:
        document.querySelector('[role="dialog"] [data-slot="dialog-title"]')
          ?.textContent ?? null,
      closeButton: document.querySelector('[role="dialog"] button')
        ?.textContent,
    }
    await act(async () => {
      await userEvent.click(
        page.getByRole('button', { name: 'Close sync dialog' }),
      )
    })

    const readCloseOutput = () => ({
      openOutput,
      dialogOpen: document.querySelector('[role="dialog"]') !== null,
    })

    expect(readCloseOutput()).toEqual({
      openOutput: {
        editorVisible: true,
        routeStayedOnArticle: true,
        dialogTitle: '本文ファイルへの自動同期',
        closeButton: 'Close sync dialog',
      },
      dialogOpen: false,
    })
  })

  it('shows sync errors, reauthentication, and the unsynced state', async () => {
    const article: Article = {
      id: 'article-i',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(articleDoc, '# Starting point\n')
    renderWorkspace(article, articleDoc, {
      requiresAuthentication: true,
      error: 'Sync needs attention.',
      syncStatus: 'unsynced',
    })

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })

    const readSyncOutput = () => ({
      syncError: host?.querySelector('[role="alert"]')?.textContent,
      reauthentication: host?.querySelector('[aria-live="assertive"] button')
        ?.textContent,
      syncState: host?.querySelector('[data-state="unsynced"]')?.textContent,
    })
    expect(readSyncOutput()).toEqual({
      syncError: 'Sync needs attention.',
      reauthentication: 'ログインし直す',
      syncState: '○ 未同期',
    })
  })

  it('shows the offline banner while the browser is offline and removes it after reconnecting', () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const article: Article = {
      id: 'article-offline',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    renderWorkspace(article, articleDoc)

    const readBanner = () => host?.querySelector('[role="status"]')?.textContent
    const offlineBanner = readBanner()
    onLine.mockReturnValue(true)
    act(() => {
      window.dispatchEvent(new Event('online'))
    })

    const readBannerOutput = () => ({
      offlineBanner,
      onlineBanner: readBanner(),
    })
    expect(readBannerOutput()).toEqual({
      offlineBanner:
        'オフラインです。この端末で開いたことのある記事だけ編集できます。変更は端末に保存され、つながったら同期します。',
      onlineBanner: undefined,
    })
  })

  it('replaces body only while the editor view is available', async () => {
    const article: Article = {
      id: 'article-j',
      title: 'A useful article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const articleDoc = new Y.Doc()
    doc = articleDoc
    setBody(articleDoc, '# Starting point\n')
    let initialReplacementResult: string | undefined
    let bodyAfterEarlyCall: string | undefined
    let liveReplacement: string | undefined
    let staleReplaceBody: ((value: string) => Result<void, Error>) | undefined
    renderWorkspace(article, articleDoc, {
      articleNotice: ({ replaceBody }) => {
        staleReplaceBody ??= replaceBody
        if (initialReplacementResult === undefined) {
          initialReplacementResult = replaceBody('# Too early\n').match(
            () => 'ready',
            (error) => error.name,
          )
          bodyAfterEarlyCall = getBody(articleDoc).toJSON()
        }
        return (
          <button
            onClick={() => {
              liveReplacement = replaceBody('# Exported body\n').match(
                () => 'ready',
                (error) => error.name,
              )
            }}
            type="button"
          >
            Replace body
          </button>
        )
      },
    })

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: article.title }))
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: 'Replace body' }))
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: 'blog-writer' }))
    })
    const staleReplacement = staleReplaceBody?.('# Stale replacement\n')
    const staleReplacementResult = staleReplacement?.match(
      () => 'ready',
      (error) => error.name,
    )
    const bodyAfterStaleCall = getBody(articleDoc).toJSON()

    const readReplaceBodyOutput = () => ({
      initialReplacementResult,
      bodyAfterEarlyCall,
      liveReplacement,
      staleReplacementResult,
      bodyAfterStaleCall,
    })
    expect(readReplaceBodyOutput()).toEqual({
      initialReplacementResult: 'EditorNotReadyError',
      bodyAfterEarlyCall: '# Starting point\n',
      liveReplacement: 'ready',
      staleReplacementResult: 'EditorNotReadyError',
      bodyAfterStaleCall: '# Exported body\n',
    })
  })

  it('keeps a stale body replacement scoped to its original article', async () => {
    const firstArticle: Article = {
      id: 'article-old',
      title: 'First article',
      createdAt: Date.UTC(2026, 0, 15),
    }
    const secondArticle: Article = {
      id: 'article-new',
      title: 'Second article',
      createdAt: Date.UTC(2026, 0, 16),
    }
    const firstDoc = new Y.Doc()
    const secondDoc = new Y.Doc()
    doc = firstDoc
    additionalDocs = [secondDoc]
    setBody(
      firstDoc,
      `# First article body
`,
    )
    setBody(
      secondDoc,
      `# Second article body
`,
    )
    const documents = new Map([
      [firstArticle.id, firstDoc],
      [secondArticle.id, secondDoc],
    ])
    const client: SyncClientApi = {
      start: () => okAsync(undefined),
      getArticleIndexState: () => 'synced',
      openDocument: (id) => ok(documents.get(id) ?? firstDoc),
      createArticle: () => ok(firstArticle),
      duplicateArticle: () => okAsync(firstArticle),
      trashArticle: () => ok(undefined),
      restoreArticle: () => ok(undefined),
      updateArticleTitle: () => ok(undefined),
      updateArticleExportSettings: () => ok(undefined),
      recordSharedArticle: () => ok(undefined),
      listArticles: () => [firstArticle, secondArticle],
      isLoadingLocalCopy: () => false,
      readArticleBody: () => '',
      getArticleSummary: () => undefined,
      getStatus: () => 'synced',
      getSyncedAt: () => undefined,
      hasContent: () => true,
      reconnect: () => {},
      getConnectionFailureCount: () => 0,
      getError: () => undefined,
      requiresAuthentication: () => false,
      subscribe: () => () => {},
      destroy: () => {},
    }
    let staleReplaceBody: ((value: string) => Result<void, Error>) | undefined

    function ArticleEditorPageHarness({ article }: { article: Article }) {
      return (
        <ArticleEditorPage
          article={article}
          client={client}
          articleNotice={({ replaceBody }) => {
            if (article.id === firstArticle.id) {
              staleReplaceBody ??= replaceBody
            }
            return null
          }}
          onBack={() => {}}
          onLoginAgain={() => {}}
          requiresAuthentication={false}
        />
      )
    }

    host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    await act(async () => {
      root?.render(
        <StrictMode>
          <ArticleEditorPageHarness article={firstArticle} />
        </StrictMode>,
      )
      await Promise.resolve()
    })
    await act(async () => {
      root?.render(
        <StrictMode>
          <ArticleEditorPageHarness article={secondArticle} />
        </StrictMode>,
      )
      await Promise.resolve()
    })

    const staleResult = staleReplaceBody?.(`# Stale replacement
`)
    const readStaleArticleOutput = () => ({
      staleResult: staleResult?.match(
        () => 'ready',
        (error) => error.name,
      ),
      firstBody: getBody(firstDoc).toJSON(),
      secondBody: getBody(secondDoc).toJSON(),
    })
    expect(readStaleArticleOutput()).toEqual({
      staleResult: 'EditorNotReadyError',
      firstBody: `# First article body
`,
      secondBody: `# Second article body
`,
    })
  })
})
