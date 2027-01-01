import '#index.css'

import { ok, okAsync } from 'neverthrow'
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import * as Y from 'yjs'

import type { ArticlePublication } from '#article/article-publication'
import { readBody, setBody } from '#article/index'
import type { Article, SyncClientApi } from '#lib/sync-client'
import {
  ArticleWorkspace,
  type ArticleWorkspaceProps,
} from '#pages/article-workspace'

const OLDER_TITLE = 'An older article'
const NEWER_TITLE = 'A newer article'
const SEARCH_LABEL = 'タイトルと本文を検索'

const olderArticle: Article = {
  id: 'older',
  title: OLDER_TITLE,
  createdAt: Date.UTC(2026, 0, 1),
}
const articles: Article[] = [
  olderArticle,
  {
    id: 'newer',
    title: NEWER_TITLE,
    createdAt: Date.UTC(2026, 0, 10),
    updatedAt: Date.UTC(2026, 0, 20),
  },
]

let host: HTMLDivElement
let root: Root
let olderDoc: Y.Doc
let newerDoc: Y.Doc
let setExternalPublication: (value: ArticlePublication | undefined) => void
let setListedArticles: (value: Article[]) => void

function makePublication(
  status: ArticlePublication['status'],
): ArticlePublication {
  return {
    destination_id: 'sample-site',
    pull_number: 14,
    pull_url: 'https://github.com/example/site/pull/14',
    slug: 'published-entry',
    date_to_apply: '2032-04-09T05:16:00+09:00',
    path: 'posts/2032-04-09-published-entry.md',
    article_paths: ['posts/2032-04-09-published-entry.md'],
    is_update: false,
    source_sha: 'fictional-source-sha',
    desired_content_sha256: 'fictional-content-sha256',
    started_at: Date.UTC(2032, 3, 9, 5, 16),
    confirmed_commit: null,
    status,
    stage: 'ci_wait',
    checks_done: 2,
    checks_total: 4,
    waiting_for_generated_commits: false,
    failure:
      status === 'failed'
        ? {
            kind: 'article_changed',
            details: '',
            paths: [],
            checks: [],
          }
        : null,
  }
}

function renderWorkspace(
  listedArticles = articles,
  readArticlePull: ArticleWorkspaceProps['readArticlePull'] = () => undefined,
  publish?: ArticleWorkspaceProps['publish'],
  initialPublication?: ArticlePublication,
  options: Partial<
    Pick<ArticleWorkspaceProps, 'duplicatingIds' | 'duplicateFailure'> &
      Pick<SyncClientApi, 'getArticleSummary' | 'hasContent'>
  > = {},
  onOpenDocument: (id: string) => void = () => {},
) {
  const handlers = {
    onDuplicateArticle: vi.fn<(id: string) => void>(),
    onTrashArticle: vi.fn<(id: string) => void>(),
    onRestoreArticle: vi.fn<(id: string) => void>(),
  }
  const client: SyncClientApi = {
    start: () => okAsync(undefined),
    getArticleIndexState: () => 'synced',
    openDocument: (id) => {
      onOpenDocument(id)
      return ok(id === 'older' ? olderDoc : newerDoc)
    },
    createArticle: () => ok(olderArticle),
    duplicateArticle: () => okAsync(olderArticle),
    trashArticle: () => ok(undefined),
    restoreArticle: () => ok(undefined),
    updateArticleTitle: () => ok(undefined),
    updateArticleExportSettings: () => ok(undefined),
    recordSharedArticle: () => ok(undefined),
    listArticles: () => articles,
    isLoadingLocalCopy: () => false,
    readArticleBody: (id) => readBody(id === 'older' ? olderDoc : newerDoc),
    getArticleSummary: options.getArticleSummary ?? (() => undefined),
    getStatus: () => 'synced',
    getSyncedAt: () => undefined,
    hasContent: options.hasContent ?? (() => true),
    reconnect: () => {},
    getConnectionFailureCount: () => 0,
    getError: () => undefined,
    requiresAuthentication: () => false,
    subscribe: () => () => {},
    destroy: () => {},
  }

  function WorkspaceHarness() {
    const [selectedArticleId, setSelectedArticleId] = useState<string | null>(
      null,
    )
    const [publication, setPublication] = useState(initialPublication)
    const [listed, setListed] = useState(listedArticles)
    setListedArticles = setListed
    setExternalPublication = setPublication
    const workspaceArticles = listed.map((article) =>
      article.id === olderArticle.id && publication !== undefined
        ? { ...article, publication }
        : article,
    )
    return (
      <ArticleWorkspace
        readArticlePull={readArticlePull}
        articles={workspaceArticles}
        client={client}
        onCreateArticle={() => olderArticle}
        onDuplicateArticle={handlers.onDuplicateArticle}
        duplicatingIds={options.duplicatingIds ?? []}
        duplicateFailure={options.duplicateFailure}
        onOpenArticle={(id) => {
          setSelectedArticleId(id ?? null)
        }}
        onRestoreArticle={handlers.onRestoreArticle}
        onTrashArticle={handlers.onTrashArticle}
        publish={publish}
        ready
        requiresAuthentication={false}
        selectedArticleId={selectedArticleId}
        statuses={{}}
      />
    )
  }

  act(() => {
    root.render(<WorkspaceHarness />)
  })
  return handlers
}

function readList() {
  const search = host.querySelector<HTMLInputElement>(
    `input[aria-label="${SEARCH_LABEL}"]`,
  )
  return {
    titles: [...host.querySelectorAll('main li button:not([aria-label])')].map(
      (row) => row.textContent,
    ),
    sort: host.querySelector('[aria-pressed="true"]')?.textContent,
    query: search?.value,
    searchFocused: search !== null && document.activeElement === search,
  }
}

function readPublicationEditorState() {
  return {
    button:
      host.querySelector('button[aria-label="公開に失敗"]')?.textContent ??
      host.querySelector('button[aria-label="公開中"]')?.textContent,
    slug: host.querySelector('.editor-slug-text')?.textContent,
    editButton: host.querySelector('button[aria-label="slug を変更"]') !== null,
    banner: host.querySelector('[role="alert"]')?.textContent,
  }
}

function readPhoneFailureBannerState() {
  return {
    banner: host.querySelector('[role="alert"]')?.textContent ?? null,
    panel: host.querySelector('header h2')?.textContent ?? null,
  }
}

// Answers searches with `matches` and lets every other request through.
function stubSearch(matches: string[]) {
  const searches: string[] = []
  const realFetch = window.fetch.bind(window)
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input === 'string' && input.startsWith('/api/articles/search')) {
      searches.push(input)
      return Promise.resolve(Response.json({ article_ids: matches }))
    }
    return realFetch(input, init)
  })
  return searches
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  await page.viewport(1280, 800)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  olderDoc = new Y.Doc()
  newerDoc = new Y.Doc()
  setBody(olderDoc, 'A paragraph about compost.\n')
  setBody(newerDoc, 'A paragraph about beans.\n')
  vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ articles: [] })))
})

afterEach(() => {
  act(() => {
    root.unmount()
  })
  host.remove()
  olderDoc.destroy()
  newerDoc.destroy()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('article list', () => {
  it('locks the slug when the selected article is published', async () => {
    const publishedArticle: Article = {
      ...olderArticle,
      exportDestinationId: 'site-one',
      exportSlug: 'published-entry',
    }
    renderWorkspace([publishedArticle], () => ({
      article_id: publishedArticle.id,
      number: 14,
      state: 'open',
      url: 'https://github.com/writer/site-one/pull/14',
      published: true,
    }))

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: OLDER_TITLE }))
    })

    await vi.waitFor(() => {
      const readPublishedEditorState = () => ({
        slug: host.querySelector('.editor-slug-text')?.textContent,
        editButton:
          host.querySelector('button[aria-label="slug を変更"]') !== null,
      })
      expect(readPublishedEditorState()).toEqual({
        slug: 'slugpublished-entry公開済み',
        editButton: false,
      })
    })
  })

  it('opens the publication screen from the failure banner', async () => {
    const article: Article = {
      ...olderArticle,
      exportDestinationId: 'sample-site',
      exportSlug: 'published-entry',
    }
    const onOpenPublish = vi.fn()
    renderWorkspace(
      [article],
      () => undefined,
      {
        active: false,
        available: true,
        onClose: () => {},
        onOpen: onOpenPublish,
        screen: () => null,
      },
      makePublication('failed'),
    )

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: OLDER_TITLE }))
    })
    await vi.waitFor(() => {
      expect(host.querySelector('[role="alert"]')?.textContent).toEqual(
        '! 本番公開に失敗しました。公開の途中で PR の記事が変わったため、公開を止めました。',
      )
    })

    await act(async () => {
      await userEvent.click(
        page.getByRole('button', { name: '公開の画面を開く' }),
      )
    })
    expect(readPublicationEditorState()).toEqual({
      button: '! 公開に失敗',
      slug: 'slugpublished-entry',
      editButton: true,
      banner:
        '! 本番公開に失敗しました。公開の途中で PR の記事が変わったため、公開を止めました。',
    })
    expect(onOpenPublish.mock.calls.length).toEqual(1)
  })

  it('updates the editor when publication status changes', async () => {
    const article: Article = {
      ...olderArticle,
      exportDestinationId: 'sample-site',
      exportSlug: 'published-entry',
    }
    renderWorkspace(
      [article],
      () => undefined,
      {
        active: false,
        available: true,
        onClose: () => {},
        onOpen: () => {},
        screen: () => null,
      },
      makePublication('failed'),
    )

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: OLDER_TITLE }))
    })
    await vi.waitFor(() => {
      expect(host.querySelector('[role="alert"]')?.textContent).toEqual(
        '! 本番公開に失敗しました。公開の途中で PR の記事が変わったため、公開を止めました。',
      )
    })
    expect(readPublicationEditorState()).toEqual({
      button: '! 公開に失敗',
      slug: 'slugpublished-entry',
      editButton: true,
      banner:
        '! 本番公開に失敗しました。公開の途中で PR の記事が変わったため、公開を止めました。',
    })

    act(() => {
      setExternalPublication(makePublication('running'))
    })
    await vi.waitFor(() => {
      expect(host.querySelector('.editor-slug-text')?.textContent).toEqual(
        'slugpublished-entry公開中',
      )
    })
    expect(readPublicationEditorState()).toEqual({
      button: '◐ 公開中',
      slug: 'slugpublished-entry公開中',
      editButton: false,
      banner: undefined,
    })

    act(() => {
      setExternalPublication(makePublication('published'))
    })
    await vi.waitFor(() => {
      expect(host.querySelector('.editor-slug-text')?.textContent).toEqual(
        'slugpublished-entry公開済み',
      )
    })
    expect(readPublicationEditorState()).toEqual({
      button: undefined,
      slug: 'slugpublished-entry公開済み',
      editButton: false,
      banner: undefined,
    })
  })

  it('places the desktop failure banner at the start of the article column', async () => {
    const article: Article = {
      ...olderArticle,
      exportDestinationId: 'sample-site',
      exportSlug: 'published-entry',
    }
    renderWorkspace(
      [article],
      () => undefined,
      {
        active: false,
        available: true,
        onClose: () => {},
        onOpen: () => {},
        screen: () => null,
      },
      makePublication('failed'),
    )

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: OLDER_TITLE }))
    })
    await vi.waitFor(() => {
      expect(host.querySelector('[role="alert"]')).not.toBeNull()
    })

    const readBannerPlacement = () => {
      const articleElement = host.querySelector('article')
      const banner =
        articleElement?.querySelector('[role="alert"]')?.parentElement
      return {
        isFirstChild: articleElement?.firstElementChild === banner,
        fillsArticleWidth:
          articleElement !== null &&
          banner !== undefined &&
          banner !== null &&
          articleElement.getBoundingClientRect().width ===
            banner.getBoundingClientRect().width,
      }
    }
    const expectedPlacement = { isFirstChild: true, fillsArticleWidth: true }
    expect(readBannerPlacement()).toEqual(expectedPlacement)
  })

  it('shows the failure banner on the phone only while the body panel is open', async () => {
    await page.viewport(375, 812)
    const article: Article = {
      ...olderArticle,
      exportDestinationId: 'sample-site',
      exportSlug: 'published-entry',
    }
    renderWorkspace(
      [article],
      () => undefined,
      {
        active: false,
        available: true,
        onClose: () => {},
        onOpen: () => {},
        screen: () => null,
      },
      makePublication('failed'),
    )

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: OLDER_TITLE }))
    })
    await vi.waitFor(() => {
      expect(host.querySelector('[role="alert"]')?.textContent).toEqual(
        '! 本番公開に失敗しました。公開の途中で PR の記事が変わったため、公開を止めました。',
      )
    })
    await act(async () => {
      await userEvent.click(
        page
          .getByRole('toolbar', { name: '入力補助' })
          .getByRole('button', { name: 'メモ' }),
      )
    })

    expect(readPhoneFailureBannerState()).toEqual({
      banner: null,
      panel: 'メモ',
    })
  })

  it('searches without opening documents, online and offline, and asks again after an article or an offline spell', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    const setOnline = (value: boolean) => {
      online.mockReturnValue(value)
      act(() => {
        window.dispatchEvent(new Event(value ? 'online' : 'offline'))
      })
    }
    const searches = stubSearch(['older'])
    const openedIds: string[] = []
    renderWorkspace(articles, undefined, undefined, undefined, {}, (id) => {
      openedIds.push(id)
    })
    // Not wrapped in act, which would hold the rerender back until the wait ends.
    const waitForSearches = (count: number) =>
      vi.waitFor(() => {
        const read = () => ({
          searches: searches.length,
          titles: readList().titles,
        })
        expect(read()).toEqual({ searches: count, titles: [OLDER_TITLE] })
      })

    await act(async () => {
      await userEvent.fill(
        page.getByRole('textbox', { name: SEARCH_LABEL }),
        'compost',
      )
    })
    await waitForSearches(1)
    const openedWhileSearching = [...openedIds]

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: OLDER_TITLE }))
    })
    await act(async () => {
      await userEvent.click(page.getByTitle('記事の一覧へ'))
    })
    await waitForSearches(2)

    const openedBeforeOffline = openedIds.length
    setOnline(false)
    const offlineTitles = readList().titles
    const openedWhileOffline = openedIds.slice(openedBeforeOffline)
    setOnline(true)
    await waitForSearches(3)

    const query = '/api/articles/search?query=compost'
    const readResult = () => ({
      openedWhileSearching,
      offlineTitles,
      openedWhileOffline,
      searches,
    })
    expect(readResult()).toEqual({
      openedWhileSearching: [],
      offlineTitles: [OLDER_TITLE],
      openedWhileOffline: [],
      searches: [query, query, query],
    })
  })

  it('searches again when an article is restored from the trash during a search', async () => {
    const matches = ['older']
    const searches = stubSearch(matches)
    const copy: Article = {
      id: 'copy',
      title: 'A copied article',
      createdAt: Date.UTC(2025, 11, 1),
    }
    renderWorkspace([...articles, { ...copy, trashedAt: Date.UTC(2026, 0, 1) }])
    // Not wrapped in act, which would hold the rerender back until the wait ends.
    const waitForTitles = (titles: string[]) =>
      vi.waitFor(
        () => {
          expect(readList().titles).toEqual(titles)
        },
        { timeout: 3000 },
      )

    await act(async () => {
      await userEvent.fill(
        page.getByRole('textbox', { name: SEARCH_LABEL }),
        'compost',
      )
    })
    await waitForTitles([OLDER_TITLE])
    matches.push(copy.id)
    act(() => {
      setListedArticles([...articles, copy])
    })
    await waitForTitles([OLDER_TITLE, copy.title])

    const query = '/api/articles/search?query=compost'
    expect(searches).toEqual([query, query])
  })

  it('moves to the search field on / and then types it as text', async () => {
    renderWorkspace()

    await act(async () => {
      await userEvent.keyboard('/')
    })
    const afterFirstSlash = readList()
    await act(async () => {
      await userEvent.keyboard('/')
    })

    const readOutput = () => ({ afterFirstSlash, afterSecondSlash: readList() })
    expect(readOutput()).toEqual({
      afterFirstSlash: {
        titles: [NEWER_TITLE, OLDER_TITLE],
        sort: '最近編集した順',
        query: '',
        searchFocused: true,
      },
      afterSecondSlash: {
        titles: [],
        sort: '最近編集した順',
        query: '/',
        searchFocused: true,
      },
    })
  })

  it.each(['ctrlKey', 'metaKey', 'altKey'])(
    'leaves / with %s to the browser',
    (modifier) => {
      renderWorkspace()
      const event = new KeyboardEvent('keydown', {
        key: '/',
        cancelable: true,
        [modifier]: true,
      })

      act(() => {
        window.dispatchEvent(event)
      })

      const readOutput = () => ({
        list: readList(),
        defaultPrevented: event.defaultPrevented,
      })
      expect(readOutput()).toEqual({
        list: {
          titles: [NEWER_TITLE, OLDER_TITLE],
          sort: '最近編集した順',
          query: '',
          searchFocused: false,
        },
        defaultPrevented: false,
      })
    },
  )

  it.each([
    ['複製', 'onDuplicateArticle'],
    ['ゴミ箱へ移す', 'onTrashArticle'],
  ] as const)(
    'runs %s from a row without opening the article',
    async (label, handler) => {
      const handlers = renderWorkspace()

      await act(async () => {
        await userEvent.click(
          page.getByRole('button', { name: '記事の操作' }).first(),
        )
      })
      await act(async () => {
        await userEvent.click(page.getByRole('menuitem', { name: label }))
      })

      await vi.waitFor(() => {
        const readOutput = () => ({
          calls: handlers[handler].mock.calls,
          menuOpen: document.querySelector('[role="menu"]') !== null,
          list: readList(),
        })
        expect(readOutput()).toEqual({
          calls: [['newer']],
          menuOpen: false,
          list: {
            titles: [NEWER_TITLE, OLDER_TITLE],
            sort: '最近編集した順',
            query: '',
            searchFocused: false,
          },
        })
      })
    },
  )

  it('leaves trashed articles out of the list and restores them from the trash', async () => {
    const handlers = renderWorkspace([
      ...articles,
      {
        id: 'trashed',
        title: 'A trashed article',
        createdAt: Date.UTC(2026, 0, 5),
        trashedAt: Date.UTC(2026, 0, 25),
      },
    ])

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: 'ゴミ箱 (1)' }))
    })
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '戻す' }))
    })

    const readOutput = () => ({
      restored: handlers.onRestoreArticle.mock.calls,
      list: readList(),
    })
    expect(readOutput()).toEqual({
      restored: [['trashed']],
      list: {
        titles: [NEWER_TITLE, OLDER_TITLE],
        sort: '最近編集した順',
        query: '',
        searchFocused: false,
      },
    })
  })

  it('keeps the search and the order after returning from an article', async () => {
    renderWorkspace()
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: '作成した順' }))
    })
    await act(async () => {
      await userEvent.fill(
        page.getByRole('textbox', { name: SEARCH_LABEL }),
        'article',
      )
    })

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: NEWER_TITLE }))
    })
    await act(async () => {
      await userEvent.click(page.getByTitle('記事の一覧へ'))
    })

    expect(readList()).toEqual({
      titles: [OLDER_TITLE, NEWER_TITLE],
      sort: '作成した順',
      query: 'article',
      searchFocused: false,
    })
  })
})

describe('article counts', () => {
  const serverCounts = (id: string) => ({
    id,
    memo_count: 3,
    body_is_empty: true,
    proposal_count: 5,
    slug_only_proposal_count: 2,
  })
  const serverLabels = ['提案 5', 'メモ 3 · 本文なし']
  const localLabels = ['提案 1', 'メモ 7']
  const readCounts = () =>
    [...host.querySelectorAll('main li')].map((row) =>
      [...row.querySelectorAll('span')]
        .map((label) => label.textContent)
        .filter((text) => /^(提案|メモ|本文なし)/.test(text)),
    )
  const readLocalSummary = (id: string) =>
    id === 'newer'
      ? { memoCount: 7, bodyIsEmpty: false, proposalCount: 1 }
      : undefined
  const renderWithCounts = (
    listedArticles = articles,
    readArticlePull?: ArticleWorkspaceProps['readArticlePull'],
  ) => {
    renderWorkspace(listedArticles, readArticlePull, undefined, undefined, {
      getArticleSummary: readLocalSummary,
    })
  }

  it('prefers the counts of an article open in this tab over the server counts', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(
        Response.json({
          articles: [serverCounts('newer'), serverCounts('older')],
        }),
      ),
    )

    renderWithCounts()

    await vi.waitFor(() => {
      expect(readCounts()).toEqual([localLabels, serverLabels])
    })
  })

  it('leaves slug suggestions out of the server count of a published article', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(Response.json({ articles: [serverCounts('older')] })),
    )

    renderWithCounts(
      [{ ...olderArticle, exportDestinationId: 'sample-site' }],
      () => ({
        article_id: olderArticle.id,
        number: 14,
        state: 'merged',
        url: 'https://github.com/example/site/pull/14',
        published: true,
      }),
    )

    await vi.waitFor(() => {
      expect(readCounts()).toEqual([['提案 3', 'メモ 3 · 本文なし']])
    })
  })

  it('reports a failed read and reads again on request', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const responses = [
      new Response('', { status: 500 }),
      Response.json({ articles: [serverCounts('older')] }),
    ]
    vi.stubGlobal('fetch', () => Promise.resolve(responses.shift()))
    const readList = () => ({
      alert: host.querySelector('[role="alert"]')?.textContent ?? null,
      counts: readCounts(),
    })
    renderWithCounts()
    await vi.waitFor(() => {
      expect(host.querySelector('[role="alert"]')).not.toBeNull()
    })
    const failed = readList()

    await act(async () => {
      await userEvent.click(
        page.getByRole('button', { name: 'もう一度読み込む' }),
      )
    })

    await vi.waitFor(() => {
      const readStates = () => ({ failed, retried: readList() })
      expect(readStates()).toEqual({
        failed: {
          alert: '! メモと提案の数を読み込めませんでした。',
          counts: [localLabels, []],
        },
        retried: { alert: null, counts: [localLabels, serverLabels] },
      })
    })
  })

  it('hides the failed read notice after going offline', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    vi.stubGlobal('fetch', () =>
      Promise.resolve(new Response('', { status: 500 })),
    )
    const readAlert = () =>
      host.querySelector('[role="alert"]')?.textContent ?? null
    renderWithCounts()
    await vi.waitFor(() => {
      expect(readAlert()).not.toBeNull()
    })
    const whileOnline = readAlert()

    online.mockReturnValue(false)
    act(() => {
      window.dispatchEvent(new Event('offline'))
    })

    const readAlerts = () => ({ whileOnline, whileOffline: readAlert() })
    expect(readAlerts()).toEqual({
      whileOnline: '! メモと提案の数を読み込めませんでした。',
      whileOffline: null,
    })
  })

  it('drops the server counts after going offline', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    vi.stubGlobal('fetch', () =>
      Promise.resolve(Response.json({ articles: [serverCounts('older')] })),
    )
    renderWithCounts()
    await vi.waitFor(() => {
      expect(readCounts()).toEqual([localLabels, serverLabels])
    })

    online.mockReturnValue(false)
    act(() => {
      window.dispatchEvent(new Event('offline'))
    })

    expect(readCounts()).toEqual([localLabels, []])
  })

  it('reads nothing when every article is in the trash', () => {
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)

    renderWithCounts([{ ...olderArticle, trashedAt: Date.UTC(2026, 0, 25) }])

    expect(fetch.mock.calls).toEqual([])
  })

  it('reads again only after returning from an article', async () => {
    const fetch = vi.fn(() => Promise.resolve(Response.json({ articles: [] })))
    vi.stubGlobal('fetch', fetch)
    renderWithCounts()
    const onList = fetch.mock.calls.length

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: OLDER_TITLE }))
    })
    const onArticle = fetch.mock.calls.length
    await act(async () => {
      await userEvent.click(page.getByTitle('記事の一覧へ'))
    })

    const readRequests = () => ({
      onList,
      onArticle,
      returned: fetch.mock.calls.length,
    })
    expect(readRequests()).toEqual({ onList: 1, onArticle: 1, returned: 2 })
  })

  it('counts from the copies on this device while offline', () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    const offlineFlags: (boolean | undefined)[] = []

    renderWorkspace(articles, undefined, undefined, undefined, {
      getArticleSummary: (_id, _slugLocked, offline) => {
        offlineFlags.push(offline)
        return { memoCount: 7, bodyIsEmpty: false, proposalCount: 1 }
      },
    })

    const readOffline = () => ({
      counts: readCounts(),
      offlineFlags: [...new Set(offlineFlags)],
      requests: fetch.mock.calls,
    })
    expect(readOffline()).toEqual({
      counts: [localLabels, localLabels],
      offlineFlags: [true],
      requests: [],
    })
  })
})

describe('article duplication status', () => {
  it('stays on the list and off the article screen', async () => {
    renderWorkspace(articles, undefined, undefined, undefined, {
      duplicatingIds: [olderArticle.id],
      duplicateFailure: { id: olderArticle.id, title: OLDER_TITLE },
    })
    const read = () => ({
      alert: host.querySelector('[role="alert"]')?.textContent ?? null,
      progress: [...host.querySelectorAll('li span')]
        .map((label) => label.textContent)
        .filter((text) => text === '◐ 複製中'),
    })
    const onList = {
      alert: `! 「${OLDER_TITLE}」を複製できませんでした。`,
      progress: ['◐ 複製中'],
    }

    const before = read()
    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: NEWER_TITLE }))
    })
    const onArticle = read()
    await act(async () => {
      await userEvent.click(page.getByTitle('記事の一覧へ'))
    })

    const readResult = () => ({ before, onArticle, after: read() })
    expect(readResult()).toEqual({
      before: onList,
      onArticle: { alert: null, progress: [] },
      after: onList,
    })
  })
})

describe('article list while offline', () => {
  it.each([
    ['opens an article the client has the content of', true],
    ['does not open an article the client has no content of', false],
  ])('%s', (_name, opens) => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    renderWorkspace([olderArticle], undefined, undefined, undefined, {
      hasContent: () => opens,
    })

    const row = host.querySelector<HTMLButtonElement>('main li button')
    onLine.mockRestore()

    expect(row?.getAttribute('aria-disabled')).toBe(String(!opens))
  })
})
