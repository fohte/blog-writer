import '#index.css'

import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { err, ok, okAsync } from 'neverthrow'
import { act, useSyncExternalStore } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import * as Y from 'yjs'

import { createAppRouter } from '#app-router'
import type { ArticlePublication } from '#article/article-publication'
import { readBody, setBody } from '#article/body'
import type {
  ArticleFileResponse,
  ArticlePull,
  ExportDestination,
} from '#lib/article-export-api'
import type { Article, SyncClientApi, SyncState } from '#lib/sync-client'
import { SyncClientError } from '#lib/sync-client-errors'

const { useSyncClientMock, comparisons, exportFailure } = vi.hoisted(() => ({
  useSyncClientMock: vi.fn(),
  comparisons: { started: 0, finished: 0 },
  exportFailure: { active: false },
}))

vi.mock('#lib/use-sync-client', () => ({
  useSyncClient: useSyncClientMock,
}))

vi.mock('#article/export', async (importOriginal) => {
  const original = await importOriginal<typeof import('#article/export')>()
  const { errAsync } = await import('neverthrow')
  return {
    ...original,
    exportArticleBody: (
      ...args: Parameters<typeof original.exportArticleBody>
    ) =>
      exportFailure.active
        ? errAsync(new Error('The body could not be converted.'))
        : original.exportArticleBody(...args),
  }
})

vi.mock('#article/article-publish-import/body', async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import('#article/article-publish-import/body')
    >()
  return {
    ...original,
    compareArticlePublishBodies: async (
      ...args: Parameters<typeof original.compareArticlePublishBodies>
    ) => {
      comparisons.started += 1
      const comparison = await original.compareArticlePublishBodies(...args)
      comparisons.finished += 1
      return comparison
    },
  }
})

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

const article: Article = {
  id: 'sample-article',
  createdAt: Date.UTC(2032, 3, 9),
  title: 'Sample article',
  exportDestinationId: 'sample-site',
  exportSlug: 'sample-entry',
  exportFrontmatter: 'title: {{ title }}\nsummary: "Old summary"',
}

const pullUrl = 'https://github.com/example/site/pull/14'
const openPull: ArticlePull = {
  article_id: 'sample-article',
  number: 14,
  url: pullUrl,
  state: 'open',
  published: false,
}
const publishedPull: ArticlePull = {
  ...openPull,
  state: 'merged',
  published: true,
}

const synced =
  '---\ntitle: "Sample article"\nsummary: "Old summary"\n---\n\nFirst line'
const changed =
  '---\ntitle: "Renamed article"\nsummary: "New summary"\n---\n\nChanged line'

const failedPublication: ArticlePublication = {
  destination_id: 'sample-site',
  pull_number: 14,
  pull_url: pullUrl,
  slug: 'sample-entry',
  date_to_apply: null,
  path: 'posts/sample-entry.md',
  article_paths: ['posts/sample-entry.md'],
  is_update: false,
  source_sha: 'fictional-source-sha',
  desired_content_sha256: 'fictional-content-sha256',
  started_at: 1_965_000_000_000,
  confirmed_commit: null,
  status: 'failed',
  stage: 'ci_wait',
  checks_done: 0,
  checks_total: 0,
  waiting_for_generated_commits: false,
  failure: { kind: 'check_failure', details: '', paths: [], checks: [] },
}

const githubNotice = {
  message: '! GitHub に、本文にない変更があります。',
  buttons: ['差分を見る', '本文に取り込む'],
}
const bothNotice = {
  message: '! GitHub と本文の両方に変更があります。',
  buttons: ['差分を見る'],
}
const importedNotice = {
  message: 'GitHub での変更を本文に取り込みました。',
  buttons: ['元に戻す'],
}

type State = { article: Article; syncStatus: SyncState }

let doc: Y.Doc
let root: Root | undefined
let host: HTMLDivElement
let router: ReturnType<typeof createAppRouter>
let state: State
let snapshot: unknown
const listeners = new Set<() => void>()
let pulls: ArticlePull[]
let remoteContent: string | null
let remoteFailure: boolean
let settingsFailure: boolean
let fileReads: number
let indexState: ReturnType<SyncClientApi['getArticleIndexState']>
let format: ExportDestination['format']

const client: SyncClientApi = {
  start: () => okAsync(undefined),
  getArticleIndexState: () => indexState,
  openDocument: () => ok(doc),
  createArticle: () => ok(article),
  duplicateArticle: () => okAsync(article),
  trashArticle: () => ok(undefined),
  restoreArticle: () => ok(undefined),
  updateArticleTitle: (_id, title) => {
    publishState({ article: { ...state.article, title } })
    return ok(undefined)
  },
  updateArticleExportSettings: (_id, settings) => {
    if (settingsFailure)
      return err(new SyncClientError('Not saved', new Error('Not saved')))
    if ('exportFrontmatter' in settings) {
      const rest = { ...state.article }
      delete rest.exportFrontmatter
      publishState({
        article:
          settings.exportFrontmatter === undefined
            ? rest
            : { ...rest, exportFrontmatter: settings.exportFrontmatter },
      })
    }
    return ok(undefined)
  },
  recordSharedArticle: () => ok(undefined),
  listArticles: () => [state.article],
  isLoadingLocalCopy: () => false,
  readArticleBody: () => '',
  getArticleSummary: () => undefined,
  getStatus: () => state.syncStatus,
  getSyncedAt: () => undefined,
  hasContent: () => true,
  reconnect: () => {},
  getConnectionFailureCount: () => 0,
  getError: () => undefined,
  requiresAuthentication: () => false,
  subscribe: () => () => {},
  destroy: () => {},
}

function publishState(next: Partial<State>) {
  state = { ...state, ...next }
  snapshot = {
    articles: [state.article],
    statuses: { [state.article.id]: state.syncStatus },
    client,
    canCreate: true,
    ready: true,
    error: undefined,
    requiresAuthentication: false,
    createArticle: () => undefined,
    duplicateArticle: () => {},
    trashArticle: () => {},
    restoreArticle: () => {},
  }
  for (const listener of listeners) listener()
}

useSyncClientMock.mockImplementation(() =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => snapshot,
  ),
)

function handleFetch(input: RequestInfo | URL) {
  const url =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.href
        : input.url
  if (url === '/api/export/destinations')
    return Response.json({ destinations: [{ ...destination, format }] })
  if (url === '/api/export/sample-site/pulls') return Response.json({ pulls })
  if (url.startsWith('/api/export/sample-site/articles/sample-article?')) {
    fileReads += 1
    if (remoteFailure) return new Response('', { status: 502 })
    const pull = pulls[0]
    const response: ArticleFileResponse = {
      path: remoteContent === null ? null : 'posts/sample-entry.md',
      content: remoteContent,
      sha: remoteContent === null ? null : 'fictional-sha',
      updated_at: null,
      pull_request:
        pull === undefined || pull.state === 'closed'
          ? null
          : { number: pull.number, url: pull.url, state: pull.state },
      published:
        pull?.published === true
          ? { path: 'posts/sample-entry.md', date: null }
          : null,
    }
    return Response.json(response)
  }
  if (url === '/api/articles/summaries') return Response.json({ articles: [] })
  return Response.json({ enabled: false })
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
}

async function waitFor(assertion: () => void) {
  await vi.waitFor(async () => {
    await flush()
    assertion()
  })
}

function readNotice() {
  const message = [...host.querySelectorAll('[role="status"]')].find(
    ({ textContent }) => textContent.includes('GitHub'),
  )
  if (message === undefined || message.closest('[hidden]') !== null) return null
  return {
    message: message.textContent,
    buttons: [...(message.parentElement?.querySelectorAll('button') ?? [])].map(
      ({ textContent }) => textContent,
    ),
  }
}

function readEditor() {
  return {
    notice: readNotice(),
    fileReads,
    comparisons: comparisons.started,
    alerts: host.querySelectorAll('[role="alert"]').length,
    path: router.state.location.pathname,
  }
}

const editorPath = '/articles/sample-article'

function readArticle() {
  return {
    body: readBody(doc),
    title: state.article.title,
    frontmatter: state.article.exportFrontmatter,
    records: doc.getMap('lastSharedArticles').toJSON(),
  }
}

const originalArticle = {
  body: 'First line',
  title: 'Sample article',
  frontmatter: 'title: {{ title }}\nsummary: "Old summary"',
  records: { [JSON.stringify(['sample-site', pullUrl])]: synced },
}

const importedArticle = {
  body: 'Changed line',
  title: 'Renamed article',
  frontmatter: 'title: {{ title }}\nsummary: "New summary"',
  records: { [JSON.stringify(['sample-site', pullUrl])]: changed },
}

async function renderApp(path = '/articles/sample-article') {
  router = createAppRouter(createMemoryHistory({ initialEntries: [path] }))
  await act(async () => {
    root?.render(<RouterProvider router={router} />)
    await Promise.resolve()
  })
}

async function waitForNotice(expected: ReturnType<typeof readNotice>) {
  await waitFor(() => {
    expect(readNotice()).toEqual(expected)
  })
}

async function click(name: string) {
  await act(async () => {
    await userEvent.click(page.getByRole('button', { name, exact: true }))
  })
}

async function change(update: () => void) {
  await act(async () => {
    update()
    await Promise.resolve()
  })
  await flush()
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('fetch', (input: RequestInfo | URL) =>
    Promise.resolve(handleFetch(input)),
  )
  await page.viewport(1280, 900)
  doc = new Y.Doc()
  setBody(doc, 'First line')
  doc
    .getMap<string>('lastSharedArticles')
    .set(JSON.stringify(['sample-site', pullUrl]), synced)
  publishState({ article, syncStatus: 'synced' })
  pulls = [openPull]
  remoteContent = changed
  remoteFailure = false
  settingsFailure = false
  indexState = 'synced'
  format = 'markdown'
  fileReads = 0
  comparisons.started = 0
  comparisons.finished = 0
  exportFailure.active = false
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  host.remove()
  doc.destroy()
  vi.unstubAllGlobals()
})

describe('the notice of changes on GitHub in the editor', () => {
  it.each([
    { name: 'an open pull request', pull: openPull, reads: 1 },
    {
      name: 'a published article',
      pull: publishedPull,
      reads: 1,
    },
    {
      name: 'a closed pull request',
      pull: { ...openPull, state: 'closed' as const },
      reads: 0,
    },
    { name: 'no pull request', pull: undefined, reads: 0 },
  ])(
    'reads the destination $reads time(s) for $name',
    async ({ pull, reads }) => {
      pulls = pull === undefined ? [] : [pull]
      await renderApp()
      await flush()
      await flush()

      expect(fileReads).toBe(reads)
    },
  )

  it.each([
    {
      name: 'only GitHub changed',
      arrange: () => {},
      expected: { notice: githubNotice, fileReads: 1, comparisons: 1 },
    },
    {
      name: 'both sides changed',
      arrange: () => {
        setBody(doc, 'First line\n\nWritten here')
      },
      expected: { notice: bothNotice, fileReads: 1, comparisons: 1 },
    },
    {
      name: 'there is no record of the shared article',
      arrange: () => {
        setBody(doc, 'First line\n\nWritten here')
        doc.getMap('lastSharedArticles').clear()
      },
      expected: { notice: bothNotice, fileReads: 1, comparisons: 1 },
    },
    {
      name: 'only the body changed',
      arrange: () => {
        setBody(doc, 'Written here')
        remoteContent = synced
      },
      expected: { notice: null, fileReads: 1, comparisons: 1 },
    },
    {
      name: 'the destination has no article',
      arrange: () => {
        remoteContent = null
      },
      expected: { notice: null, fileReads: 1, comparisons: 0 },
    },
    {
      name: 'the destination cannot be read',
      arrange: () => {
        remoteFailure = true
      },
      expected: { notice: null, fileReads: 1, comparisons: 0 },
    },
    {
      name: 'the body cannot be converted',
      arrange: () => {
        exportFailure.active = true
      },
      expected: { notice: null, fileReads: 0, comparisons: 0 },
    },
  ])('matches the state when $name', async ({ arrange, expected }) => {
    arrange()
    await renderApp()
    await flush()
    await waitFor(() => {
      expect(comparisons.finished).toBe(comparisons.started)
    })
    await flush()

    expect(readEditor()).toEqual({ ...expected, alerts: 0, path: editorPath })
  })

  it('stays away while the article is being published', async () => {
    publishState({
      article: {
        ...article,
        publication: {
          ...failedPublication,
          status: 'running',
          failure: null,
        },
      },
    })
    await renderApp()
    await flush()
    await flush()

    expect(readEditor()).toEqual({
      notice: null,
      fileReads: 0,
      comparisons: 0,
      alerts: 0,
      path: editorPath,
    })
  })

  it.each([
    { name: 'desktop', width: 1280 },
    { name: 'phone', width: 390 },
  ])('goes below the publication failure on $name', async ({ width }) => {
    await page.viewport(width, 900)
    publishState({ article: { ...article, publication: failedPublication } })
    await renderApp()
    await waitForNotice(githubNotice)

    expect(
      [...host.querySelectorAll('[role="alert"], [role="status"]')]
        .map(({ textContent }) => textContent)
        .filter((text) => /本番公開|GitHub/.test(text)),
    ).toEqual([
      '! 本番公開に失敗しました。CI の check が失敗しています。',
      githubNotice.message,
    ])
  })

  async function readAroundSync(
    delay: () => void,
    finish: () => void,
  ): Promise<ReturnType<typeof readEditor>[]> {
    delay()
    await renderApp()
    await flush()
    await flush()
    const before = readEditor()

    await change(finish)
    await waitForNotice(githubNotice)
    return [before, readEditor()]
  }

  it.each([
    {
      name: 'the article',
      delay: () => {
        setBody(doc, 'Outdated line')
        doc.getMap('lastSharedArticles').clear()
        publishState({ syncStatus: 'syncing' })
      },
      finish: () => {
        setBody(doc, 'First line')
        doc
          .getMap<string>('lastSharedArticles')
          .set(JSON.stringify(['sample-site', pullUrl]), synced)
        publishState({ syncStatus: 'synced' })
      },
    },
    {
      name: 'the article list',
      delay: () => {
        indexState = 'local'
      },
      finish: () => {
        indexState = 'synced'
        publishState({ article: { ...state.article } })
      },
    },
  ])('compares only after $name has synced', async ({ delay, finish }) => {
    expect(await readAroundSync(delay, finish)).toStrictEqual([
      {
        notice: null,
        fileReads: 0,
        comparisons: 0,
        alerts: 0,
        path: editorPath,
      },
      {
        notice: githubNotice,
        fileReads: 1,
        comparisons: 1,
        alerts: 0,
        path: editorPath,
      },
    ])
  })

  it.each([
    {
      name: 'body',
      edit: () => {
        setBody(doc, 'First line, extended')
      },
    },
    {
      name: 'title',
      edit: () => {
        client.updateArticleTitle(article.id, 'Typed title')
      },
    },
    {
      name: 'frontmatter',
      edit: () => {
        client.updateArticleExportSettings(article.id, {
          exportFrontmatter: 'title: {{ title }}\nsummary: "Typed summary"',
        })
      },
    },
  ])('stops offering the import once the $name is edited', async ({ edit }) => {
    await renderApp()
    await waitForNotice(githubNotice)

    await change(edit)

    expect(readEditor()).toEqual({
      notice: bothNotice,
      fileReads: 1,
      comparisons: 1,
      alerts: 0,
      path: editorPath,
    })
  })

  it('raises no notice for edits after finding no change', async () => {
    remoteContent = synced
    doc.getMap('lastSharedArticles').clear()
    await renderApp()
    await waitFor(() => {
      expect(comparisons.finished).toBe(1)
    })

    await change(() => {
      setBody(doc, 'Written here')
      client.updateArticleTitle(article.id, 'Typed title')
    })

    expect(readEditor()).toEqual({
      notice: null,
      fileReads: 1,
      comparisons: 1,
      alerts: 0,
      path: editorPath,
    })
  })

  async function importAndUndo(
    destinationFormat: ExportDestination['format'],
    pull: ArticlePull,
  ) {
    format = destinationFormat
    pulls = [pull]
    await renderApp()
    await waitForNotice(githubNotice)
    const before = readArticle()

    await click('本文に取り込む')
    await waitForNotice(importedNotice)
    const imported = readArticle()

    await click('元に戻す')
    await waitForNotice(githubNotice)
    return { before, imported, restored: readArticle(), fileReads }
  }

  it.each([
    {
      name: 'an open pull request in markdown',
      destinationFormat: 'markdown' as const,
      pull: openPull,
    },
    {
      name: 'an open pull request in mdx',
      destinationFormat: 'mdx' as const,
      pull: openPull,
    },
    {
      name: 'a published article',
      destinationFormat: 'markdown' as const,
      pull: publishedPull,
    },
  ])(
    'imports the changes and restores them on undo for $name',
    async ({ destinationFormat, pull }) => {
      expect(await importAndUndo(destinationFormat, pull)).toEqual({
        before: originalArticle,
        imported: importedArticle,
        restored: originalArticle,
        fileReads: 1,
      })
    },
  )

  it.each([
    {
      name: 'body',
      edit: () => {
        setBody(doc, 'Changed line, extended')
      },
    },
    {
      name: 'title',
      edit: () => {
        client.updateArticleTitle(article.id, 'Typed title')
      },
    },
    {
      name: 'frontmatter',
      edit: () => {
        client.updateArticleExportSettings(article.id, {
          exportFrontmatter: 'title: {{ title }}\nsummary: "Typed summary"',
        })
      },
    },
  ])('drops the undo after the $name is edited', async ({ edit }) => {
    await renderApp()
    await waitForNotice(githubNotice)
    await click('本文に取り込む')
    await waitForNotice(importedNotice)

    await change(edit)

    expect(readNotice()).toEqual(null)
  })

  it('drops the undo after leaving the editor', async () => {
    await renderApp()
    await waitForNotice(githubNotice)
    await click('本文に取り込む')
    await waitForNotice(importedNotice)

    await change(() => {
      void router.navigate({ to: '/' })
    })
    await change(() => {
      router.history.back()
    })
    await waitFor(() => {
      expect(comparisons.finished).toBe(comparisons.started)
    })
    await flush()

    // On open, for the baseline the import wrote, and on reopen.
    expect(readEditor()).toEqual({
      notice: null,
      fileReads: 2,
      comparisons: 3,
      alerts: 0,
      path: editorPath,
    })
  })

  it('opens publishing without touching the body when the import fails', async () => {
    await renderApp()
    await waitForNotice(githubNotice)
    settingsFailure = true

    await click('本文に取り込む')
    await waitFor(() => {
      expect(router.state.location.pathname).toBe(
        '/articles/sample-article/export',
      )
    })

    expect(readArticle()).toEqual(originalArticle)
  })

  function readLocation() {
    return { fileReads, path: router.state.location.pathname }
  }

  async function publishAndReturn() {
    await renderApp()
    await waitForNotice(githubNotice)

    await click('差分を見る')
    await waitFor(() => {
      expect(fileReads).toBe(2)
    })
    await flush()
    const publishing = readLocation()

    remoteContent = synced
    await change(() => {
      router.history.back()
    })
    await waitFor(() => {
      expect(fileReads).toBe(3)
    })
    await flush()
    return { publishing, returned: readLocation(), notice: readNotice() }
  }

  it('reads the destination again after returning from publishing', async () => {
    expect(await publishAndReturn()).toEqual({
      publishing: { fileReads: 2, path: `${editorPath}/export` },
      returned: { fileReads: 3, path: editorPath },
      notice: null,
    })
  })

  it('keeps the undo while switching panels on a phone', async () => {
    await page.viewport(390, 844)
    await renderApp()
    await waitForNotice(githubNotice)
    await click('本文に取り込む')
    await waitForNotice(importedNotice)

    await click('メモ')
    await waitForNotice(null)
    await click('閉じる')
    await waitForNotice(importedNotice)

    expect(fileReads).toBe(1)
  })
})
