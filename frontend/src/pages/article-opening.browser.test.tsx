import '#index.css'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import * as Y from 'yjs'

import { setBody } from '#article/index'
import {
  type Article,
  createSyncClient,
  type SyncClientApi,
} from '#lib/sync-client'
import { ARTICLE_INDEX_DOC_ID } from '#lib/sync-client-document'
import { markUnsent } from '#lib/sync-client-local-article'
import { ArticleEditorPage } from '#pages/article-editor-page'
import { UnindexedArticlePage } from '#pages/unindexed-article-page'

const article: Article = {
  id: 'article-elsewhere',
  title: 'A sample article',
  createdAt: Date.UTC(2026, 0, 15),
}

class FakeProvider {
  synced = false
  wsconnected = false
  wsconnecting = true
  private close = () => {}
  private status: (event: { status: 'connected' }) => void = () => {}
  private sync: (isSynced: boolean) => void = () => {}

  constructor(readonly doc: Y.Doc) {}

  onConnectionClose(listener: () => void) {
    this.close = listener
  }

  onStatus(listener: (event: { status: 'connected' }) => void) {
    this.status = listener
  }

  onSync(listener: (isSynced: boolean) => void) {
    this.sync = listener
  }

  destroy() {}

  fail() {
    this.wsconnecting = false
    act(() => {
      this.close()
    })
  }

  deliver(body: string) {
    const server = new Y.Doc()
    setBody(server, body)
    act(() => {
      Y.applyUpdate(this.doc, Y.encodeStateAsUpdate(server))
      this.status({ status: 'connected' })
      this.sync(true)
    })
  }
}

let host: HTMLDivElement
let root: Root
let client: SyncClientApi
let providers: Map<string, FakeProvider[]>
let localCopiesLoaded: boolean
let localCopyListeners: (() => void)[]
let connectionBlocked: boolean

/** The latest connection to `docId`. */
function provider(docId: string) {
  const found = providers.get(docId)?.at(-1)
  if (!found) throw new Error(`No connection for ${docId}`)
  return found
}

function connectionCount(docId: string) {
  return providers.get(docId)?.length ?? 0
}

function loadLocalCopies() {
  localCopiesLoaded = true
  act(() => {
    for (const listener of localCopyListeners) listener()
  })
}

function openUnindexedArticle() {
  act(() => {
    root.render(
      <UnindexedArticlePage
        articleId={article.id}
        client={client}
        onBack={() => {}}
        onLoginAgain={() => {}}
        requiresAuthentication={false}
      />,
    )
  })
}

function setOnline(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
  act(() => {
    window.dispatchEvent(new Event(online ? 'online' : 'offline'))
  })
}

function openArticle() {
  act(() => {
    root.render(
      <ArticleEditorPage
        article={article}
        client={client}
        onBack={() => {}}
        onLoginAgain={() => {}}
        requiresAuthentication={false}
      />,
    )
  })
}

async function retry() {
  await act(async () => {
    await userEvent.click(
      page.getByRole('button', { name: 'もう一度読み込む' }),
    )
  })
}

function readScreen() {
  const main = host.querySelector('main')
  return {
    heading: main?.querySelector('h1')?.textContent ?? null,
    titleField:
      main?.querySelector<HTMLInputElement>('input[aria-label="タイトル"]')
        ?.value ?? null,
    loading: main?.querySelector('[aria-busy="true"]') != null,
    offline:
      main?.querySelector('[role="status"]:not([aria-busy])')?.textContent ??
      null,
    alert: main?.querySelector('[role="alert"] p')?.textContent ?? null,
    body: main?.querySelector('.cm-content')?.textContent ?? null,
    menu: host.querySelector('[aria-label="記事の操作"]') !== null,
    memoField: host.querySelector('#new-memo') !== null,
  }
}

const blank = {
  heading: null,
  titleField: null,
  loading: false,
  offline: null,
  alert: null,
  body: null,
  menu: false,
  memoField: false,
}
const loading = { ...blank, heading: article.title, loading: true }
const failed = {
  ...blank,
  heading: article.title,
  alert: '! 記事を読み込めませんでした。',
}
const offline = {
  ...blank,
  heading: article.title,
  offline:
    'オフラインです。この記事は、まだこの端末にありません。つながったら読み込みます。',
}
const editor = (body: string) => ({
  ...blank,
  titleField: article.title,
  body,
  menu: true,
  memoField: true,
})

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  await page.viewport(1280, 800)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  providers = new Map()
  localCopiesLoaded = true
  localCopyListeners = []
  connectionBlocked = false
  client = createSyncClient({
    createDoc: () => new Y.Doc(),
    createPersistence: () => ({
      get synced() {
        return localCopiesLoaded
      },
      on: (_event, listener) => {
        localCopyListeners.push(listener)
      },
    }),
    createWebsocketProvider: (_url, docId, doc) => {
      if (connectionBlocked) throw new Error('Connection blocked')
      const created = new FakeProvider(doc)
      providers.set(docId, [...(providers.get(docId) ?? []), created])
      return created
    },
    createArticleId: () => article.id,
    now: () => Date.UTC(2026, 0, 16),
    checkAccessRedirect: () => Promise.resolve('unreachable'),
  })._unsafeUnwrap()
})

afterEach(() => {
  act(() => {
    root.unmount()
  })
  client.destroy()
  host.remove()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('opening an article that is not on this device', () => {
  it('shows nothing to edit until the body arrives', () => {
    openArticle()
    const waiting = readScreen()
    provider(article.id).deliver('Written elsewhere.')

    const readScreens = () => [waiting, readScreen()]

    expect(readScreens()).toEqual([loading, editor('Written elsewhere.')])
  })

  it('offers to load again after a failure, until the body arrives', async () => {
    openArticle()
    provider(article.id).fail()
    const afterFailure = readScreen()
    await retry()
    const afterRetry = readScreen()
    const connectionsAfterRetry = connectionCount(article.id)
    provider(article.id).fail()
    const afterSecondFailure = readScreen()
    provider(article.id).deliver('Written elsewhere.')

    const readOutput = () => ({
      connectionsAfterRetry,
      screens: [afterFailure, afterRetry, afterSecondFailure, readScreen()],
    })

    expect(readOutput()).toEqual({
      connectionsAfterRetry: 2,
      screens: [failed, loading, failed, editor('Written elsewhere.')],
    })
  })

  it('reconnects right away instead of reporting an earlier failure', () => {
    client.openDocument(article.id)
    provider(article.id).fail()
    openArticle()

    const readOutput = () => ({
      connections: connectionCount(article.id),
      screen: readScreen(),
    })

    expect(readOutput()).toEqual({ connections: 2, screen: loading })
  })

  it.each([
    ['still connecting', false],
    ['open', true],
  ])('keeps a connection that is %s', (_name, connected) => {
    client.openDocument(article.id)
    const connection = provider(article.id)
    connection.wsconnected = connected
    connection.wsconnecting = !connected
    openArticle()

    const readOutput = () => ({
      connections: connectionCount(article.id),
      screen: readScreen(),
    })

    expect(readOutput()).toEqual({ connections: 1, screen: loading })
  })

  it('loads once back online', () => {
    setOnline(false)
    openArticle()
    provider(article.id).fail()
    const whileOffline = readScreen()
    const connectionsWhileOffline = connectionCount(article.id)
    setOnline(true)

    const readOutput = () => ({
      connectionsWhileOffline,
      connectionsAfter: connectionCount(article.id),
      screens: [whileOffline, readScreen()],
    })

    expect(readOutput()).toEqual({
      connectionsWhileOffline: 1,
      connectionsAfter: 2,
      screens: [offline, loading],
    })
  })

  it('offers to load again when no connection could be created', async () => {
    localCopiesLoaded = false
    connectionBlocked = true
    openArticle()
    loadLocalCopies()
    const afterFailure = readScreen()
    connectionBlocked = false
    await retry()
    const afterRetry = readScreen()
    provider(article.id).deliver('Written elsewhere.')

    const readScreens = () => [afterFailure, afterRetry, readScreen()]

    expect(readScreens()).toEqual([
      failed,
      loading,
      editor('Written elsewhere.'),
    ])
  })
})

describe('opening an article that is on this device', () => {
  it('shows the editor right away while offline', () => {
    setOnline(false)
    markUnsent(article.id)
    openArticle()

    expect(readScreen()).toEqual(editor(''))
  })

  it('shows no editor until the copy on this device has been read', () => {
    localCopiesLoaded = false
    setOnline(false)
    markUnsent(article.id)
    openArticle()
    const beforeLoad = readScreen()
    loadLocalCopies()

    const readScreens = () => [beforeLoad, readScreen()]

    expect(readScreens()).toEqual([
      { ...blank, titleField: article.title, loading: true },
      editor(''),
    ])
  })

  it('keeps the editor when the connection drops and the record is gone', () => {
    markUnsent(article.id)
    openArticle()
    localStorage.clear()
    provider(article.id).fail()
    setOnline(false)

    expect(readScreen()).toEqual(editor(''))
  })
})

describe('opening an article the index does not list', () => {
  it('does not call it offline before the local index has loaded', () => {
    localCopiesLoaded = false
    setOnline(false)
    openUnindexedArticle()
    provider(ARTICLE_INDEX_DOC_ID).fail()
    const beforeLoad = readScreen()
    loadLocalCopies()

    const readScreens = () => [beforeLoad, readScreen()]

    expect(readScreens()).toEqual([
      { ...blank, loading: true },
      { ...offline, heading: null },
    ])
  })

  it('waits on the index, with no title to show', async () => {
    openUnindexedArticle()
    const waiting = readScreen()
    provider(ARTICLE_INDEX_DOC_ID).fail()
    const afterFailure = readScreen()
    await retry()

    const readScreens = () => [waiting, afterFailure, readScreen()]

    expect(readScreens()).toEqual([
      { ...blank, loading: true },
      { ...failed, heading: null },
      { ...blank, loading: true },
    ])
  })
})
