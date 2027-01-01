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
import type { ExportDestination } from '#lib/article-export-api'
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
  actionError?: string | undefined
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
  destinationResponses: Array<Response | Promise<Response>> = [
    Response.json({ destinations: [] }),
  ],
) {
  let destinationResponseIndex = 0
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
    if (url === '/api/export/destinations') {
      const response =
        destinationResponses[
          Math.min(destinationResponseIndex, destinationResponses.length - 1)
        ] ?? Response.json({ destinations: [] })
      destinationResponseIndex += 1
      return Promise.resolve(response)
    }
    if (url === '/api/articles/summaries') {
      return Promise.resolve(Response.json({ articles: [] }))
    }
    return Promise.resolve(handle(url, init))
  })
  vi.stubGlobal('fetch', fetchMock)
}

function installAppFetch() {
  installFetch(() => new Response('{}'))
}

function installPublishingFetch() {
  const destination: ExportDestination = {
    id: 'sample-site',
    repository: 'example/site',
    base_branch: 'main',
    path_template: 'posts/{slug}.md',
    article_url_template: null,
    format: 'markdown',
    frontmatter_template: 'title: {{ title }}',
    frontmatter_fields: [],
  }
  installFetch(() => new Response('{}'), false, undefined, [
    Response.json({ destinations: [destination] }),
  ])
}

async function renderApp(
  articleDoc = doc,
  initialPath = '/',
  useBrowserHistory = false,
  initialSyncState: Partial<{
    articles: Article[]
    indexState: 'loading' | 'local' | 'synced'
    ready: boolean
    error: string
    actionError: string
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
    error?: string
    actionError?: string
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
    duplicateArticle: () => okAsync(article),
    trashArticle: () => ok(undefined),
    restoreArticle: () => ok(undefined),
    updateArticleTitle: () => ok(undefined),
    updateArticleExportSettings: () => ok(undefined),
    recordSharedArticle: () => ok(undefined),
    listArticles: () => syncState.articles,
    isLoadingLocalCopy: () => false,
    readArticleBody: () => '',
    getArticleSummary: () => undefined,
    getStatus: () => 'synced' as const,
    getSyncedAt: () => undefined,
    hasContent: () => true,
    reconnect: () => {},
    getConnectionFailureCount: () => 0,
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
    error: syncState.error,
    actionError: syncState.actionError,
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

function readArticlePublishHistory(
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
  if (host?.querySelector('main h1')?.textContent === '公開')
    return { path, screen: 'publish' }
  const status = host?.querySelector('main [role="status"]')?.textContent
  if (status === '記事を開いています') return { path, screen: 'loading' }
  if (status?.startsWith('オフラインです。') === true)
    return { path, screen: 'offline' }
  const editor = host?.querySelector('.cm-content')
  if (editor && editor.closest('[hidden]') === null)
    return { path, screen: 'article' }
  return { path, screen: 'list' }
}

function hasPublishAction() {
  return [...(host?.querySelectorAll('header button') ?? [])].some(
    (button) => button.textContent.trim() === '公開',
  )
}

function fileSyncActionItem() {
  return [
    ...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
  ].find(({ textContent }) =>
    textContent.startsWith('本文ファイルへの自動同期'),
  )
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

describe('sync and action errors', () => {
  const readAlerts = () =>
    [...(host?.querySelectorAll('[role="alert"]') ?? [])].map(
      (alert) => alert.textContent,
    )

  it.each([
    {
      name: 'a failed list action on the list and not on the article screen',
      errors: { error: 'A sync error', actionError: 'An action error' },
      expectedOnList: ['An action error'],
    },
    {
      name: 'a sync error on both the list and the article screen',
      errors: { error: 'A sync error' },
      expectedOnList: ['A sync error'],
    },
  ])('shows $name', async ({ errors, expectedOnList }) => {
    installAppFetch()
    await renderApp(doc, '/', false, errors)
    const onList = readAlerts()

    await openArticle()

    await waitFor(() => {
      const readOutput = () => ({ onList, onArticle: readAlerts() })
      expect(readOutput()).toEqual({
        onList: expectedOnList,
        onArticle: ['A sync error'],
      })
    })
  })
})

describe('browser history navigation', () => {
  it('keeps the article editor mounted while moving between article and publishing', async () => {
    installPublishingFetch()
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
    await waitFor(() => {
      if (!hasPublishAction())
        throw new Error('The publish action did not render')
    })
    const editor = host?.querySelector('.cm-content')

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '公開' }))
    })
    await waitFor(() => {
      if (router?.state.location.pathname !== '/articles/article-a/export')
        throw new Error('The publish route did not open')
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
      readArticlePublishHistory(editorStayedMounted, listStatePreserved),
    ).toEqual({
      path: '/articles/article-a',
      browserPath: '/articles/article-a',
      editorStayedMounted: true,
      listStatePreserved: true,
    })
  })

  it('returns to the list from the article header button', async () => {
    installPublishingFetch()
    await renderApp(doc, '/', true)
    await openArticle()
    await waitFor(() => {
      if (router?.state.location.pathname !== '/articles/article-a')
        throw new Error('The article route did not open')
    })
    await waitFor(() => {
      if (!hasPublishAction())
        throw new Error('The publish action did not render')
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

  it('returns to the article when the publish screen back button is pressed', async () => {
    installPublishingFetch()
    await renderApp(doc, '/', true)
    await openArticle()
    await waitFor(() => {
      if (router?.state.location.pathname !== '/articles/article-a')
        throw new Error('The article route did not open')
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '公開' }))
    })
    await waitFor(() => {
      if (router?.state.location.pathname !== '/articles/article-a/export')
        throw new Error('The publish route did not open')
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '← 本文に戻る' }))
    })
    await waitFor(() => {
      if (router?.state.location.pathname !== '/articles/article-a')
        throw new Error('The publish screen did not return to the article')
    })
    await navigateBack()
    await waitFor(() => {
      if (router?.state.location.pathname !== '/')
        throw new Error('The browser back did not return to the list')
    })

    expect(readRoutePaths()).toEqual(['/', '/'])
  })

  it('opens the same file sync dialog from the banner and action menu', async () => {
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
      if (document.querySelector('[role="dialog"]') === null)
        throw new Error('The file sync dialog did not open from the banner')
    })
    const bannerDialog = {
      path: router?.state.location.pathname,
      title: document.querySelector(
        '[role="dialog"] [data-slot="dialog-title"]',
      )?.textContent,
      editorVisible:
        host?.querySelector('.cm-editor')?.closest('[hidden]') === null,
    }
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '閉じる' }))
    })
    await waitFor(() => {
      if (document.querySelector('[role="dialog"]') !== null)
        throw new Error('The file sync dialog did not close')
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '記事の操作' }))
      await userEvent.click(
        page.getByRole('menuitem', { name: /^本文ファイルへの自動同期…/ }),
      )
    })
    await waitFor(() => {
      if (document.querySelector('[role="dialog"]') === null)
        throw new Error('The file sync dialog did not open from the menu')
    })

    const readDialogOutput = () => ({
      bannerDialog,
      menuDialog: {
        path: router?.state.location.pathname,
        title: document.querySelector(
          '[role="dialog"] [data-slot="dialog-title"]',
        )?.textContent,
        editorVisible:
          host?.querySelector('.cm-editor')?.closest('[hidden]') === null,
      },
    })

    expect(readDialogOutput()).toEqual({
      bannerDialog: {
        path: '/articles/article-a',
        title: '本文ファイルへの自動同期',
        editorVisible: true,
      },
      menuDialog: {
        path: '/articles/article-a',
        title: '本文ファイルへの自動同期',
        editorVisible: true,
      },
    })
  })

  it('opens the file sync dialog from the banner path change action', async () => {
    const missingFile = {
      content: null,
      content_hash: null,
      path: 'notes/sample.md',
      status: 'external_changed' as const,
    }
    installFetch(
      (url) =>
        url.endsWith('/file-sync')
          ? Response.json(missingFile)
          : new Response('{}'),
      true,
    )
    const syncArticle: Article = {
      ...article,
      syncFilePath: missingFile.path,
      syncFileStatus: missingFile.status,
    }
    await renderApp(doc, '/articles/article-a', true, {
      articles: [syncArticle],
    })
    await waitFor(() => {
      if (
        host?.querySelector('[aria-label="ファイル同期"]') === null ||
        ![...document.querySelectorAll('button')].some(
          ({ textContent }) => textContent === 'パスを指定し直す',
        )
      )
        throw new Error('The path change action did not render')
    })
    await act(async () => {
      await userEvent.click(
        page.getByRole('button', { name: 'パスを指定し直す' }),
      )
    })
    await waitFor(() => {
      if (
        document.querySelector('[role="dialog"] [data-slot="dialog-title"]')
          ?.textContent !== '本文ファイルへの自動同期'
      )
        throw new Error('The file sync dialog did not open')
    })

    const readPathChangeOutput = () => ({
      dialogOpen: document.querySelector('[role="dialog"]') !== null,
      pathInput: document.querySelector<HTMLInputElement>(
        '[role="dialog"] input',
      )?.value,
      route: router?.state.location.pathname,
    })
    expect(readPathChangeOutput()).toEqual({
      dialogOpen: true,
      pathInput: 'notes/sample.md',
      route: '/articles/article-a',
    })
  })

  it('hides file sync status when the server disables file sync', async () => {
    installFetch(() => new Response('{}'), false)
    const syncArticle: Article = {
      ...article,
      syncFilePath: 'notes/sample.md',
      syncFileStatus: 'synced',
    }
    await renderApp(doc, '/articles/article-a', true, {
      articles: [syncArticle],
    })
    await waitFor(() => {
      if (host?.querySelector('[aria-label="記事の操作"]') === null)
        throw new Error('The editor action menu did not render')
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '記事の操作' }))
    })

    const readDisabledSyncOutput = () => ({
      fileStatus:
        [...(host?.querySelectorAll('header span') ?? [])].find(
          ({ textContent }) => textContent.startsWith('ファイル '),
        )?.textContent ?? null,
      syncMenuItem:
        [
          ...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
        ].find(({ textContent }) =>
          textContent.startsWith('本文ファイルへの自動同期'),
        )?.textContent ?? null,
    })
    expect(readDisabledSyncOutput()).toEqual({
      fileStatus: null,
      syncMenuItem: null,
    })
  })

  it.each([
    { name: 'not configured', directory: undefined },
    { name: 'empty', directory: '' },
  ] as const)(
    'omits the sync folder row when its directory is $name',
    async ({ directory }) => {
      const configuration = {
        enabled: true,
        ...(directory === undefined ? {} : { directory }),
      }
      installFetch(
        () => Response.json({ status: 'unset', path: null }),
        false,
        { payload: configuration },
      )
      await renderApp(doc, '/articles/article-a', true)
      await waitFor(() => {
        if (host?.querySelector('[aria-label="記事の操作"]') === null)
          throw new Error('The editor action menu did not render')
      })
      await act(async () => {
        await userEvent.click(page.getByRole('button', { name: '記事の操作' }))
        await userEvent.click(
          page.getByRole('menuitem', { name: /^本文ファイルへの自動同期…/ }),
        )
      })
      await waitFor(() => {
        if (document.querySelector('[role="dialog"]') === null)
          throw new Error('The file sync dialog did not open')
      })

      const readDirectoryOutput = () => ({
        directoryRows: [...document.querySelectorAll('dt')].filter(
          (item) => item.textContent === '同期フォルダー',
        ).length,
      })
      expect(readDirectoryOutput()).toEqual({ directoryRows: 0 })
    },
  )

  it('shows the configured sync folder in the file sync dialog', async () => {
    const directory = `/vault/${'unbreakabledirectoryname'.repeat(10)}`
    await page.viewport(320, 812)
    installFetch(() => Response.json({ status: 'unset', path: null }), false, {
      payload: { enabled: true, directory },
    })
    await renderApp(doc, '/articles/article-a', true)
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '記事の操作' }))
    })
    await waitFor(() => {
      if (fileSyncActionItem() === undefined)
        throw new Error('The file sync action did not render')
    })
    await act(async () => {
      await userEvent.click(
        page.getByRole('menuitem', { name: /^本文ファイルへの自動同期…/ }),
      )
    })
    await waitFor(() => {
      const label = [...document.querySelectorAll('dt')].find(
        (item) => item.textContent === '同期フォルダー',
      )
      if (label?.nextElementSibling?.textContent !== directory)
        throw new Error('The sync folder did not render')
    })

    const readDirectory = () => {
      const label = [...document.querySelectorAll('dt')].find(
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

  it('keeps the file sync option disabled when its configuration cannot load', async () => {
    installFetch(() => Response.json({ status: 'unset', path: null }), false, {
      status: 503,
      payload: { error: 'The sync service is unavailable' },
    })
    await renderApp(doc, '/articles/article-a', true)
    await waitFor(() => {
      if (host?.querySelector('[aria-label="記事の操作"]') === null)
        throw new Error('The editor action menu did not render')
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '記事の操作' }))
    })
    await waitFor(() => {
      const item = document.querySelector<HTMLButtonElement>(
        '[role="menuitem"]:last-of-type',
      )
      if (item === null || !item.disabled)
        throw new Error('The sync configuration error did not render')
    })

    const readConfigurationOutput = () => ({
      menuItems: [
        ...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'),
      ].map((item) => ({
        disabled: item.disabled,
        text: item.textContent,
      })),
      fileStatus: [...(host?.querySelectorAll('span') ?? [])].find(
        ({ textContent }) => textContent.startsWith('ファイル '),
      )?.textContent,
      dialogOpen: document.querySelector('[role="dialog"]') !== null,
    })

    expect(readConfigurationOutput()).toEqual({
      menuItems: [
        { disabled: false, text: 'Markdown で保存' },
        { disabled: false, text: 'MDX で保存' },
        {
          disabled: true,
          text: '本文ファイルへの自動同期…! 同期設定を読み込めませんでした',
        },
      ],
      fileStatus: 'ファイル ! 読み込めません',
      dialogOpen: false,
    })
  })

  it('hides publishing while destinations are loading', async () => {
    const destination: ExportDestination = {
      id: 'sample-site',
      repository: 'example/site',
      base_branch: 'main',
      path_template: 'posts/{slug}.md',
      article_url_template: null,
      format: 'markdown',
      frontmatter_template: 'title: {{ title }}',
      frontmatter_fields: [],
    }
    let resolveDestinations: ((response: Response) => void) | undefined
    const pendingResponse = new Promise<Response>((resolve) => {
      resolveDestinations = resolve
    })
    installFetch(() => new Response('{}'), false, undefined, [pendingResponse])
    await renderApp(doc, '/articles/article-a', true)
    await waitFor(() => {
      if (host?.querySelector('[aria-label="記事の操作"]') === null)
        throw new Error('The editor action menu did not render')
    })

    const whileLoading = hasPublishAction()
    resolveDestinations?.(Response.json({ destinations: [destination] }))
    await act(async () => {
      await pendingResponse
      await Promise.resolve()
      await Promise.resolve()
    })
    await waitFor(() => {
      if (!hasPublishAction())
        throw new Error('The publish action did not appear after loading')
    })

    const readDestinationLoadingOutput = () => ({
      whileLoading,
      afterResponse: hasPublishAction(),
      destinationRequests: fetchMock.mock.calls.filter(([input]) =>
        String(input).includes('/api/export/destinations'),
      ).length,
    })

    expect(readDestinationLoadingOutput()).toEqual({
      whileLoading: false,
      afterResponse: true,
      destinationRequests: 1,
    })
  })

  it('keeps publishing hidden when destinations are unavailable', async () => {
    let resolveDestinations: ((response: Response) => void) | undefined
    const pendingResponse = new Promise<Response>((resolve) => {
      resolveDestinations = resolve
    })
    installFetch(() => new Response('{}'), false, undefined, [pendingResponse])
    await renderApp(doc, '/articles/article-a', true)
    await waitFor(() => {
      if (host?.querySelector('[aria-label="記事の操作"]') === null)
        throw new Error('The editor action menu did not render')
    })
    resolveDestinations?.(
      Response.json({ error: 'unavailable' }, { status: 503 }),
    )
    await act(async () => {
      await pendingResponse
      await Promise.resolve()
      await Promise.resolve()
    })

    const readUnavailableOutput = () => ({
      destinationRequests: fetchMock.mock.calls.filter(([input]) =>
        String(input).includes('/api/export/destinations'),
      ).length,
      publishAction: hasPublishAction(),
    })
    expect(readUnavailableOutput()).toEqual({
      destinationRequests: 1,
      publishAction: false,
    })
  })

  it('shows a destination error and retry action for a non-JSON 503', async () => {
    installFetch(() => new Response('{}'), false, undefined, [
      new Response('Service unavailable', { status: 503 }),
    ])
    await renderApp(doc, '/articles/article-a/export', true)
    await waitFor(() => {
      if (
        document.querySelector('[role="alert"]')?.textContent !==
        '! 公開先を読み込めませんでした。'
      )
        throw new Error('The destination load error did not render')
    })
    await waitFor(() => {
      if (
        [...(host?.querySelectorAll('button') ?? [])].some(
          ({ textContent }) => textContent === 'もう一度読み込む',
        )
      )
        return
      throw new Error('The destination retry action did not render')
    })

    const readDestinationFailureOutput = () => ({
      destinationRequests: fetchMock.mock.calls.filter(([input]) =>
        String(input).includes('/api/export/destinations'),
      ).length,
      alert: document.querySelector('[role="alert"]')?.textContent ?? null,
      retryAction: [...(host?.querySelectorAll('button') ?? [])].some(
        ({ textContent }) => textContent === 'もう一度読み込む',
      ),
      formVisible: host?.querySelector('section[aria-label="PR"]') !== null,
    })

    expect(readDestinationFailureOutput()).toEqual({
      destinationRequests: 1,
      alert: '! 公開先を読み込めませんでした。',
      retryAction: true,
      formVisible: false,
    })
  })

  it('shows only the publish header and heading for a direct URL with no destinations', async () => {
    installAppFetch()
    await renderApp(doc, '/articles/article-a/export', true)
    await waitFor(() => {
      if (host?.querySelector('main h1')?.textContent !== '公開')
        throw new Error('The publish heading did not render')
    })

    const visibleMain = [...(host?.querySelectorAll('main') ?? [])].find(
      (main) => main.closest('[hidden]') === null,
    )
    const readDirectPublishOutput = () => ({
      route: router?.state.location.pathname,
      backLabel: [...(host?.querySelectorAll('header button') ?? [])].find(
        (button) => button.textContent === '← 本文に戻る',
      )?.textContent,
      heading: visibleMain?.querySelector('h1')?.textContent,
      mainChildren: [...(visibleMain?.children ?? [])].map((child) =>
        child.tagName.toLowerCase(),
      ),
      formVisible: host?.querySelector('section[aria-label="PR"]') !== null,
      publishAction: hasPublishAction(),
    })

    expect(readDirectPublishOutput()).toEqual({
      route: '/articles/article-a/export',
      backLabel: '← 本文に戻る',
      heading: '公開',
      mainChildren: ['h1'],
      formVisible: false,
      publishAction: false,
    })
  })

  it('retries loading destinations and restores the publish form after success', async () => {
    const destination: ExportDestination = {
      id: 'sample-site',
      repository: 'example/site',
      base_branch: 'main',
      path_template: 'posts/{slug}.md',
      article_url_template: null,
      format: 'markdown',
      frontmatter_template: 'title: {{ title }}',
      frontmatter_fields: [],
    }
    installFetch(() => new Response('{}'), false, undefined, [
      Response.json({ error: 'Temporary failure' }, { status: 500 }),
      Response.json({ destinations: [destination] }),
    ])
    await renderApp(doc, '/articles/article-a', true)
    await waitFor(() => {
      if (!hasPublishAction())
        throw new Error(
          'The publish action did not appear after the load error',
        )
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '公開' }))
    })
    await waitFor(() => {
      if (router?.state.location.pathname !== '/articles/article-a/export')
        throw new Error('The publish route did not open after the load error')
    })
    await waitFor(() => {
      if (
        document.querySelector('[role="alert"]')?.textContent !==
        '! 公開先を読み込めませんでした。'
      )
        throw new Error('The destination error did not render')
    })
    await act(async () => {
      await userEvent.click(
        page.getByRole('button', { name: 'もう一度読み込む' }),
      )
    })
    await waitFor(() => {
      if (host?.querySelector('section[aria-label="PR"]') === null)
        throw new Error('The publish form did not render after retry')
    })

    const readDestinationRetryOutput = () => ({
      destinationRequests: fetchMock.mock.calls.filter(([input]) =>
        String(input).includes('/api/export/destinations'),
      ).length,
      destinationErrorVisible:
        document.querySelector('[role="alert"]')?.textContent ===
        '! 公開先を読み込めませんでした。',
      heading: host?.querySelector('main h1')?.textContent,
      formVisible: host?.querySelector('section[aria-label="PR"]') !== null,
      publishAction: hasPublishAction(),
    })

    expect(readDestinationRetryOutput()).toEqual({
      destinationRequests: 2,
      destinationErrorVisible: false,
      heading: '公開',
      formVisible: true,
      publishAction: true,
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
    [true, 'loading'],
    [false, 'offline'],
  ] as const)(
    'stays on an article missing from the local index (online: %s)',
    async (online, screen) => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
      installAppFetch()

      await renderApp(doc, '/articles/missing', true, {
        articles: [],
        indexState: 'local',
      })

      expect(readRenderedRoute()).toEqual({ path: '/articles/missing', screen })
    },
  )

  it.each([
    ['/articles/article-a', '/articles/article-a', 'article'],
    ['/articles/article-a/export', '/articles/article-a/export', 'publish'],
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
