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
  connectCount = 0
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

  connect() {
    this.connectCount += 1
  }

  destroy() {}

  fail() {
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
let providers: Map<string, FakeProvider>

function provider(docId: string) {
  const found = providers.get(docId)
  if (!found) throw new Error(`No connection for ${docId}`)
  return found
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
  }
}

const blank = {
  heading: null,
  titleField: null,
  loading: false,
  offline: null,
  alert: null,
  body: null,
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
})

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  await page.viewport(1280, 800)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  providers = new Map()
  client = createSyncClient({
    createDoc: () => new Y.Doc(),
    createPersistence: () => ({ synced: true, on: () => {} }),
    createWebsocketProvider: (_url, docId, doc) => {
      const created = new FakeProvider(doc)
      providers.set(docId, created)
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
    const connection = provider(article.id)
    connection.fail()
    const afterFailure = readScreen()
    await retry()
    const afterRetry = readScreen()
    const attemptsOnRetry = connection.connectCount
    connection.fail()
    const afterSecondFailure = readScreen()
    connection.deliver('Written elsewhere.')

    const readOutput = () => ({
      attemptsOnRetry,
      screens: [afterFailure, afterRetry, afterSecondFailure, readScreen()],
    })

    expect(readOutput()).toEqual({
      attemptsOnRetry: 1,
      screens: [failed, loading, failed, editor('Written elsewhere.')],
    })
  })

  it('reconnects right away instead of reporting an earlier failure', () => {
    client.openDocument(article.id)
    const connection = provider(article.id)
    connection.fail()
    openArticle()

    const readOutput = () => ({
      attempts: connection.connectCount,
      screen: readScreen(),
    })

    expect(readOutput()).toEqual({ attempts: 1, screen: loading })
  })

  it('loads once back online', () => {
    setOnline(false)
    openArticle()
    const whileOffline = readScreen()
    const attemptsWhileOffline = provider(article.id).connectCount
    setOnline(true)

    const readOutput = () => ({
      attemptsWhileOffline,
      attemptsAfter: provider(article.id).connectCount,
      screens: [whileOffline, readScreen()],
    })

    expect(readOutput()).toEqual({
      attemptsWhileOffline: 0,
      attemptsAfter: 1,
      screens: [offline, loading],
    })
  })
})

describe('opening an article that is on this device', () => {
  it('shows the editor right away while offline', () => {
    setOnline(false)
    markUnsent(article.id)
    openArticle()

    expect(readScreen()).toEqual(editor(''))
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
  it('waits on the index, with no title to show', async () => {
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
