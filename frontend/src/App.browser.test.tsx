import '#index.css'

import { EditorView } from '@codemirror/view'
import {
  createBrowserHistory,
  createMemoryHistory,
  RouterProvider,
} from '@tanstack/react-router'
import { ok, okAsync } from 'neverthrow'
import { act, useSyncExternalStore } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import * as Y from 'yjs'

import { createAppRouter } from '#app-router'
import { addSource, getBody, setBody } from '#article/index'
import type { Article, SyncClientApi, SyncState } from '#lib/sync-client'

const { useSyncClientMock } = vi.hoisted(() => ({
  useSyncClientMock: vi.fn(),
}))

vi.mock('#lib/use-sync-client', () => ({
  useSyncClient: useSyncClientMock,
}))

const article: Article = {
  id: 'article-a',
  title: 'A sample article',
  createdAt: Date.UTC(2026, 0, 15),
}

let doc: Y.Doc
let root: Root | undefined
let router: ReturnType<typeof createAppRouter> | undefined
let host: HTMLDivElement | undefined
let fetchMock: ReturnType<typeof vi.fn>
type MockSyncClientState = {
  articles: Article[]
  statuses: Record<string, SyncState>
  client: SyncClientApi
  canCreate: boolean
  ready: boolean
  error: string | undefined
  requiresAuthentication: boolean
  createArticle: () => Article | undefined
  duplicateArticle: (id: string) => void
  trashArticle: (id: string) => void
  restoreArticle: (id: string) => void
}
let mockSyncClientState: MockSyncClientState | undefined
const mockSyncClientListeners = new Set<() => void>()

const subscribeToMockSyncClient = (listener: () => void) => {
  mockSyncClientListeners.add(listener)
  return () => mockSyncClientListeners.delete(listener)
}

const setMockSyncClientState = (state: MockSyncClientState) => {
  mockSyncClientState = state
  for (const listener of mockSyncClientListeners) listener()
}

useSyncClientMock.mockImplementation(() =>
  useSyncExternalStore(subscribeToMockSyncClient, () => {
    if (mockSyncClientState === undefined)
      throw new Error('The sync client mock was not initialized')
    return mockSyncClientState
  }),
)

function installFetch(
  handle: (url: string, init: RequestInit) => Response | Promise<Response>,
  fileSyncEnabled = false,
  fileSyncConfiguration?: { status?: number; payload: unknown },
) {
  fetchMock = vi.fn((input: RequestInfo | URL, init: RequestInit = {}) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url
    if (url === '/api/file-sync/configuration') {
      return Promise.resolve(
        fileSyncConfiguration
          ? Response.json(fileSyncConfiguration.payload, {
              ...(fileSyncConfiguration.status === undefined
                ? {}
                : { status: fileSyncConfiguration.status }),
            })
          : Response.json({ enabled: fileSyncEnabled }),
      )
    }
    if (url === '/api/export/destinations')
      return Promise.resolve(new Response(JSON.stringify({ destinations: [] })))
    return Promise.resolve(handle(url, init))
  })
  vi.stubGlobal('fetch', fetchMock)
}

function installAppFetch() {
  installFetch(() => new Response('{}'))
}

async function renderApp(
  articleDoc = doc,
  initialPath = '/',
  useBrowserHistory = false,
  initialSyncState: Partial<{
    articles: Article[]
    indexState: 'loading' | 'local' | 'synced'
    ready: boolean
  }> = {},
) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  if (useBrowserHistory) window.history.replaceState(null, '', initialPath)
  const history = useBrowserHistory
    ? createBrowserHistory()
    : createMemoryHistory({ initialEntries: [initialPath] })
  const appRouter = createAppRouter(history)
  router = appRouter
  const syncState: {
    articles: Article[]
    indexState: 'loading' | 'local' | 'synced'
    ready: boolean
  } = {
    articles: [article],
    indexState: 'synced',
    ready: true,
    ...initialSyncState,
  }
  const client = {
    start: () => okAsync(undefined),
    getArticleIndexState: () => syncState.indexState,
    openDocument: () => ok(articleDoc),
    createArticle: () => ok(article),
    duplicateArticle: () => ok(article),
    trashArticle: () => ok(undefined),
    restoreArticle: () => ok(undefined),
    updateArticleTitle: () => ok(undefined),
    updateArticleExportSettings: () => ok(undefined),
    listArticles: () => syncState.articles,
    getArticleSummary: () => undefined,
    getStatus: () => 'synced' as const,
    getSyncedAt: () => undefined,
    getError: () => undefined,
    requiresAuthentication: () => false,
    subscribe: () => () => {},
    destroy: () => {},
  } satisfies SyncClientApi
  const mockSyncState = (): MockSyncClientState => ({
    articles: syncState.articles,
    statuses: Object.fromEntries(
      syncState.articles.map(({ id }) => [id, 'synced' as const]),
    ),
    client,
    canCreate: syncState.ready,
    ready: syncState.ready,
    error: undefined,
    requiresAuthentication: false,
    createArticle: () => undefined,
    duplicateArticle: () => {},
    trashArticle: () => {},
    restoreArticle: () => {},
  })
  setMockSyncClientState(mockSyncState())
  await act(async () => {
    root?.render(<RouterProvider router={appRouter} />)
    await Promise.resolve()
  })
  return {
    updateSyncState: async (next: Partial<typeof syncState>) => {
      await act(async () => {
        Object.assign(syncState, next)
        setMockSyncClientState(mockSyncState())
        await Promise.resolve()
      })
    },
  }
}

async function waitFor(assertion: () => void) {
  await vi.waitFor(async () => {
    await act(async () => {
      await Promise.resolve()
    })
    assertion()
  })
}

async function openArticle() {
  await act(async () => {
    await userEvent.click(page.getByRole('button', { name: article.title }))
  })
}

async function navigateBack() {
  await act(async () => {
    router?.history.back()
    await Promise.resolve()
  })
}

function readArticleExportHistory(
  editorStayedMounted: boolean,
  listStatePreserved: boolean,
) {
  return {
    path: router?.state.location.pathname,
    browserPath: window.location.pathname,
    editorStayedMounted,
    listStatePreserved,
  }
}

function readRoutePaths() {
  return [router?.state.location.pathname, window.location.pathname]
}

function readRenderedRoute() {
  const path = router?.state.location.pathname
  if (host?.querySelector('nav[aria-label="書き出しの形"]'))
    return { path, screen: 'export' }
  if (
    host?.querySelector('[role="status"]')?.textContent === '記事を読み込み中…'
  )
    return { path, screen: 'loading' }
  const editor = host?.querySelector('.cm-content')
  if (editor && editor.closest('[hidden]') === null)
    return { path, screen: 'article' }
  return { path, screen: 'list' }
}

function readSelectedExportSection() {
  return host?.querySelector(
    'nav[aria-label="書き出しの形"] button[aria-current="true"] span',
  )?.textContent
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  await page.viewport(1280, 900)
  doc = new Y.Doc()
  setBody(doc, '# Research topic\n\nA sentence to edit.\n')
})

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  router = undefined
  host?.remove()
  host = undefined
  doc.destroy()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('browser history navigation', () => {
  it('keeps the article editor mounted while moving between article and export', async () => {
    installAppFetch()
    await renderApp(doc, '/', true)
    await act(async () => {
      await userEvent.fill(
        page.getByRole('textbox', { name: 'タイトルと本文を検索' }),
        'sample',
      )
      await userEvent.click(page.getByRole('button', { name: '作成した順' }))
    })
    await openArticle()
    await waitFor(() => {
      if (router?.state.location.pathname !== '/articles/article-a')
        throw new Error('The article route did not open')
    })
    const editor = host?.querySelector('.cm-content')

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '書き出し' }))
    })
    await waitFor(() => {
      if (router?.state.location.pathname !== '/articles/article-a/export')
        throw new Error('The export route did not open')
    })
    const editorStayedMounted = editor === host?.querySelector('.cm-content')
    await navigateBack()
    await waitFor(() => {
      if (router?.state.location.pathname !== '/articles/article-a')
        throw new Error('The article route did not return')
    })
    await navigateBack()
    await waitFor(() => {
      if (router?.state.location.pathname !== '/')
        throw new Error('The list route did not return')
    })
    const appHost = host
    if (appHost === undefined) throw new Error('The application did not render')
    const listStatePreserved =
      appHost.querySelector<HTMLInputElement>(
        'input[aria-label="タイトルと本文を検索"]',
      )?.value === 'sample' &&
      appHost.querySelector('[aria-pressed="true"]')?.textContent ===
        '作成した順'
    await act(async () => {
      router?.history.forward()
      await Promise.resolve()
    })
    await waitFor(() => {
      if (router?.state.location.pathname !== '/articles/article-a')
        throw new Error('The forward route did not open')
    })

    expect(
      readArticleExportHistory(editorStayedMounted, listStatePreserved),
    ).toEqual({
      path: '/articles/article-a',
      browserPath: '/articles/article-a',
      editorStayedMounted: true,
      listStatePreserved: true,
    })
  })

  it('returns to the list from the article header button', async () => {
    installAppFetch()
    await renderApp(doc, '/', true)
    await openArticle()
    await waitFor(() => {
      if (router?.state.location.pathname !== '/articles/article-a')
        throw new Error('The article route did not open')
    })
    await act(async () => {
      await userEvent.click(page.getByTitle('記事の一覧へ'))
    })
    await waitFor(() => {
      if (router?.state.location.pathname !== '/')
        throw new Error('The article header did not return to the list')
    })

    expect(readRoutePaths()).toEqual(['/', '/'])
  })

  it('returns to the article when the export screen back button is pressed', async () => {
    installAppFetch()
    await renderApp(doc, '/', true)
    await openArticle()
    await waitFor(() => {
      if (router?.state.location.pathname !== '/articles/article-a')
        throw new Error('The article route did not open')
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '書き出し' }))
    })
    await waitFor(() => {
      if (router?.state.location.pathname !== '/articles/article-a/export')
        throw new Error('The export route did not open')
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '← 本文に戻る' }))
    })
    await waitFor(() => {
      if (router?.state.location.pathname !== '/articles/article-a')
        throw new Error('The export screen did not return to the article')
    })
    await navigateBack()
    await waitFor(() => {
      if (router?.state.location.pathname !== '/')
        throw new Error('The browser back did not return to the list')
    })

    expect(readRoutePaths()).toEqual(['/', '/'])
  })

  it('opens the file sync section from the article sync banner', async () => {
    installFetch(() => new Response('{}'), true)
    const syncArticle: Article = {
      ...article,
      syncFilePath: '/articles/sample.md',
      syncFileStatus: 'external_changed',
    }
    await renderApp(doc, '/articles/article-a', true, {
      articles: [syncArticle],
    })
    await waitFor(() => {
      if (!host?.querySelector('[aria-label="ファイル同期"]'))
        throw new Error('The file sync banner did not render')
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '差分を見る' }))
    })
    await waitFor(() => {
      if (
        router?.state.location.pathname !== '/articles/article-a/export' ||
        readSelectedExportSection() !== '本文ファイルへ自動同期'
      )
        throw new Error('The file sync export section did not open')
    })

    const readExportOutput = () => ({
      ...readRenderedRoute(),
      selectedSection: readSelectedExportSection(),
    })
    expect(readExportOutput()).toEqual({
      path: '/articles/article-a/export',
      screen: 'export',
      selectedSection: '本文ファイルへ自動同期',
    })
  })

  it('shows the configured sync folder in the export section', async () => {
    const directory = `/vault/${'unbreakabledirectoryname'.repeat(10)}`
    await page.viewport(320, 812)
    installFetch(() => Response.json({ status: 'unset', path: null }), false, {
      payload: { enabled: true, directory },
    })
    await renderApp(doc, '/articles/article-a/export', true)
    await waitFor(() => {
      const label = [...(host?.querySelectorAll('span') ?? [])].find(
        (item) => item.textContent === '同期フォルダー',
      )
      if (label?.nextElementSibling?.textContent !== directory)
        throw new Error('The sync folder did not render')
    })

    const readDirectory = () => {
      const label = [...(host?.querySelectorAll('span') ?? [])].find(
        (item) => item.textContent === '同期フォルダー',
      )
      const path = label?.nextElementSibling
      return {
        label: label?.textContent ?? null,
        path: path?.textContent ?? null,
        fits: path != null && path.scrollWidth <= path.clientWidth,
      }
    }
    expect(readDirectory()).toEqual({
      label: '同期フォルダー',
      path: directory,
      fits: true,
    })
  })

  it('keeps the file sync option and shows the configuration error when it cannot load', async () => {
    installFetch(() => Response.json({ status: 'unset', path: null }), false, {
      status: 503,
      payload: { error: 'The sync service is unavailable' },
    })
    await renderApp(doc, '/articles/article-a/export', true)
    await waitFor(() => {
      if (!host?.querySelector('[role="alert"]'))
        throw new Error('The sync configuration error did not render')
    })

    const readFailure = () => ({
      sections: [
        ...(host?.querySelectorAll('nav[aria-label="書き出しの形"] button') ??
          []),
      ].map((button) =>
        [...button.querySelectorAll('span')].map((span) => span.textContent),
      ),
      heading: host?.querySelector('main h1')?.textContent ?? null,
      alert: host?.querySelector('[role="alert"]')?.textContent ?? null,
      pathInputCount: [...(host?.querySelectorAll('main input') ?? [])].filter(
        (input) => input.closest('[hidden]') === null,
      ).length,
    })
    expect(readFailure()).toEqual({
      sections: [
        ['本文ファイルへ自動同期', '同期設定を読み込めませんでした'],
        ['ファイルに保存', '.md / .mdx · frontmatter なし'],
      ],
      heading: '本文ファイルへ自動同期',
      alert: '同期設定を読み込めませんでした: The sync service is unavailable',
      pathInputCount: 0,
    })
  })

  it('keeps a deep article link while the article index is loading', async () => {
    installAppFetch()
    const app = await renderApp(doc, '/articles/article-a', true, {
      articles: [],
      indexState: 'loading',
    })
    await waitFor(() => {
      if (router?.state.location.pathname !== '/articles/article-a')
        throw new Error('The article route changed before the index loaded')
    })
    const whileLoading = readRenderedRoute()

    await app.updateSyncState({ articles: [article], indexState: 'synced' })
    await waitFor(() => {
      if (readRenderedRoute().screen !== 'article')
        throw new Error(
          'The article editor did not open after the index loaded',
        )
    })

    expect(whileLoading).toEqual({
      path: '/articles/article-a',
      screen: 'loading',
    })
    expect(readRenderedRoute()).toEqual({
      path: '/articles/article-a',
      screen: 'article',
    })
  })

  it.each([
    ['/articles/article-a', '/articles/article-a', 'article'],
    ['/articles/article-a/export', '/articles/article-a/export', 'export'],
    ['/settings', '/settings', 'list'],
    ['/unknown-page', '/unknown-page', 'list'],
    ['/articles/missing', '/', 'list'],
  ] as const)(
    'opens %s directly and resolves to %s',
    async (initialPath, expectedPath, expectedScreen) => {
      installAppFetch()
      await renderApp(doc, initialPath, true, {
        articles: initialPath === '/articles/missing' ? [] : [article],
      })
      await waitFor(() => {
        const rendered = readRenderedRoute()
        if (
          rendered.path !== expectedPath ||
          rendered.screen !== expectedScreen
        )
          throw new Error(`Expected ${expectedScreen} at ${expectedPath}`)
      })

      expect(readRenderedRoute()).toEqual({
        path: expectedPath,
        screen: expectedScreen,
      })
    },
  )
})

describe('article sources and editing actions', () => {
  it('renders the source panel with article sources', async () => {
    addSource(doc, {
      id: 'source-a',
      kind: 'url',
      title: 'Example source',
      url: 'https://example.invalid/report',
      fileName: null,
      checkedAt: '2026-02-01T00:00:00.000Z',
      summary: 'A source summary.',
    })._unsafeUnwrap()
    installFetch(() => Promise.resolve(new Response('', { status: 404 })))
    await renderApp()
    await openArticle()

    const readRendered = () => ({
      heading: host?.querySelector('#source-panel-heading')?.textContent,
      sourceRowVisible: [
        ...(host?.querySelectorAll('[aria-label="資料一覧"] button span') ??
          []),
      ].some((title) => title.textContent.trim() === 'Example source'),
    })
    expect(readRendered()).toEqual({
      heading: '資料',
      sourceRowVisible: true,
    })
  })

  it('moves a body block with the keyboard shortcut', async () => {
    installFetch(() => new Response('', { status: 404 }))
    await page.viewport(1280, 800)
    setBody(doc, '# First section\n\none\n\n# Second section\n\ntwo\n')
    await renderApp()
    await openArticle()
    const content = host?.querySelector<HTMLElement>('.cm-content')
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view) throw new Error('The article editor did not mount')
    await act(async () => {
      view.dispatch({ selection: { anchor: 2 } })
      view.focus()
      await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}')
    })

    const readResult = () => ({
      body: getBody(doc).toJSON(),
      editor: view.state.doc.toString(),
    })
    expect(readResult()).toEqual({
      body: '# Second section\n\ntwo\n\n# First section\n\none\n',
      editor: '# Second section\n\ntwo\n\n# First section\n\none\n',
    })
  })
})
