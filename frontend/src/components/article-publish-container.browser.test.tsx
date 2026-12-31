import { ok, okAsync } from 'neverthrow'
import { act, type Dispatch, type SetStateAction, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import * as Y from 'yjs'

import { setBody } from '#article/body'
import { prependArticleFrontmatter } from '#article/export'
import { ArticlePublishContainer } from '#components/article-publish-container'
import type { ArticlePulls } from '#hooks/use-article-pulls'
import type {
  ArticleFileResponse,
  ExportDestination,
} from '#lib/article-export-api'
import type { Article, SyncClientApi } from '#lib/sync-client'

type ArticleExportSettings = Parameters<
  SyncClientApi['updateArticleExportSettings']
>[1]

type MockResponse = { status: number; payload: unknown } | { error: Error }

let root: Root | undefined
let doc: Y.Doc | undefined
let requests: Array<{ method: string; url: string; body: unknown }> = []
let fileResponses: MockResponse[] = []
let previewResponses: MockResponse[] = []
let postResponses: MockResponse[] = []
let settingsUpdates: Array<{ id: string; settings: ArticleExportSettings }> = []
let pendingFileResponse: Promise<Response> | undefined
let setArticleState: Dispatch<SetStateAction<Article>> | undefined

const article: Article = {
  id: 'sample-article',
  createdAt: new Date(2032, 3, 9).getTime(),
  title: 'Sample article',
  exportDestinationId: 'sample-site',
  exportSlug: 'sample-entry',
  exportFrontmatter: 'title: "Sample article"\ndate: "2032-04-09"',
}
const articleFrontmatter = article.exportFrontmatter ?? ''

const destination: ExportDestination = {
  id: 'sample-site',
  repository: 'example/blog',
  base_branch: 'main',
  path_template: 'posts/{slug}.md',
  article_url_template: null,
  format: 'markdown',
  frontmatter_template: 'title: {{ title }}\ndate: {{ date }}',
  frontmatter_fields: [],
}

const destinations: ExportDestination[] = [destination]
const localTimeUpdate = new Date(2026, 0, 15, 8, 16).toISOString()
const openPull = {
  number: 14,
  url: 'https://github.com/example/blog/pull/14',
  state: 'open',
} as const
const mergedPull = {
  number: 14,
  url: 'https://github.com/example/blog/pull/14',
  state: 'merged',
} as const
const reloadPulls = vi.fn<() => void>()
const readPulls = vi.fn<ArticlePulls['read']>(() => ({
  article_id: 'sample-article',
  number: 999,
  state: 'open',
  url: 'https://github.com/example/blog/pull/999',
  published: false,
}))

function contentFor(body: string, frontmatter = article.exportFrontmatter) {
  return prependArticleFrontmatter(frontmatter ?? '', body)
}

function fileResponse(
  overrides: Partial<ArticleFileResponse> = {},
): ArticleFileResponse {
  return {
    path: 'posts/sample-entry.md',
    content: contentFor('Old body'),
    sha: 'fictional-old-sha',
    updated_at: localTimeUpdate,
    pull_request: openPull,
    published: null,
    ...overrides,
  }
}

function response(payload: unknown, status = 200) {
  return { status, payload }
}

function renderPublish(
  settings: Partial<Article> = {},
  options: {
    article?: Article
    destinations?: ExportDestination[]
    body?: string
  } = {},
) {
  const host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  doc = new Y.Doc()
  const currentDoc = doc
  const currentDestinations = options.destinations ?? destinations
  const initialArticle = options.article ?? { ...article, ...settings }
  setBody(currentDoc, options.body ?? '# Sample body')
  const client: SyncClientApi = {
    start: () => okAsync(undefined),
    getArticleIndexState: () => 'synced',
    openDocument: () => ok(currentDoc),
    createArticle: () => ok(article),
    duplicateArticle: () => ok(article),
    trashArticle: () => ok(undefined),
    restoreArticle: () => ok(undefined),
    updateArticleTitle: () => ok(undefined),
    updateArticleExportSettings: (id, nextSettings) => {
      settingsUpdates.push({ id, settings: nextSettings })
      setArticleState?.((currentArticle) => {
        const nextArticle = { ...currentArticle }
        if (nextSettings.exportDestinationId !== undefined) {
          nextArticle.exportDestinationId = nextSettings.exportDestinationId
        }
        if ('exportSlug' in nextSettings) {
          if (nextSettings.exportSlug === undefined) {
            delete nextArticle.exportSlug
          } else {
            nextArticle.exportSlug = nextSettings.exportSlug
          }
        }
        if (nextSettings.exportFrontmatter !== undefined) {
          nextArticle.exportFrontmatter = nextSettings.exportFrontmatter
        }
        return nextArticle
      })
      return ok(undefined)
    },
    listArticles: () => [article],
    getArticleSummary: () => undefined,
    getStatus: () => undefined,
    getSyncedAt: () => undefined,
    getError: () => undefined,
    requiresAuthentication: () => false,
    subscribe: () => () => {},
    destroy: () => {},
  }

  function Harness() {
    const [currentArticle, setCurrentArticle] = useState(initialArticle)
    setArticleState = setCurrentArticle
    return (
      <ArticlePublishContainer
        article={currentArticle}
        articlePulls={{ read: readPulls, reload: reloadPulls }}
        client={client}
        destinations={currentDestinations}
        doc={currentDoc}
      />
    )
  }

  act(() => root?.render(<Harness />))
  return {
    updateBody(value: string) {
      act(() => {
        setBody(currentDoc, value)
      })
    },
    updateArticle(value: Article) {
      act(() => {
        setArticleState?.(value)
      })
    },
  }
}

function makeFetchResponse(entry: MockResponse) {
  if ('error' in entry) return Promise.reject(entry.error)
  return Promise.resolve(Response.json(entry.payload, { status: entry.status }))
}

function getFileRequestCount() {
  return requests.filter(
    ({ method, url }) => method === 'GET' && !url.includes('/preview?'),
  ).length
}

function readDiffRows() {
  return [
    ...document.querySelectorAll<HTMLElement>(
      '[aria-label="差分"] > div:nth-child(2) > div',
    ),
  ].map(({ textContent }) => textContent)
}

function buttonState(label: string) {
  const button = [
    ...document.querySelectorAll<HTMLButtonElement>('button'),
  ].find(({ textContent }) => textContent === label)
  return button === undefined ? null : { label, disabled: button.disabled }
}

function readFrontmatterInputState(input: HTMLTextAreaElement) {
  const description = input
    .getAttribute('aria-describedby')
    ?.split(' ')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ')
  return { value: input.value, description }
}

function readTemplateEditState(input: HTMLTextAreaElement) {
  return {
    frontmatter: input.value,
    settingsUpdates,
    getFileRequestCount: getFileRequestCount(),
  }
}

function readTemplatePublishState(input: HTMLTextAreaElement) {
  return {
    post: requests.find(({ method }) => method === 'POST') ?? null,
    frontmatter: input.value,
    settingsUpdates,
  }
}

async function clickButton(name: string) {
  await act(async () => {
    await page.getByRole('button', { exact: true, name }).click()
  })
}

async function fillTextbox(name: string, value: string) {
  await act(async () => {
    await userEvent.fill(page.getByRole('textbox', { name }), value)
  })
}

async function waitForReact(callback: () => void) {
  await vi.waitFor(callback)
}

async function waitForButton(name: string) {
  await waitForReact(() => {
    if (buttonState(name) === null) throw new Error(`Waiting for ${name}`)
  })
}

async function waitForText(selector: string, expected: string) {
  await waitForReact(() => {
    if (document.querySelector(selector)?.textContent !== expected) {
      throw new Error(`Waiting for ${expected}`)
    }
  })
}

beforeEach(() => {
  vi.useFakeTimers({
    now: new Date(2026, 0, 15, 9, 5),
    toFake: ['Date', 'setInterval', 'clearInterval'],
  })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  requests = []
  fileResponses = []
  previewResponses = []
  postResponses = []
  settingsUpdates = []
  pendingFileResponse = undefined
  setArticleState = undefined
  reloadPulls.mockClear()
  readPulls.mockClear()
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>((input, init) => {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url
      const method = init?.method ?? 'GET'
      const body: unknown =
        typeof init?.body === 'string'
          ? (JSON.parse(init.body) as unknown)
          : null
      requests.push({ method, url, body })
      if (method === 'POST') {
        return makeFetchResponse(
          postResponses.shift() ??
            response({ url: 'https://github.com/example/blog/pull/14' }),
        )
      }
      if (url.includes('/preview?')) {
        return makeFetchResponse(
          previewResponses.shift() ?? response({ preview: null }),
        )
      }
      if (pendingFileResponse !== undefined) {
        const pending = pendingFileResponse
        pendingFileResponse = undefined
        return pending
      }
      return makeFetchResponse(
        fileResponses.shift() ?? response(fileResponse()),
      )
    }),
  )
})

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  doc?.destroy()
  doc = undefined
  setArticleState = undefined
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('ArticlePublishContainer', () => {
  it('keeps template markers in the editor and explains their exported values', async () => {
    const articleWithoutFrontmatter = { ...article }
    delete articleWithoutFrontmatter.exportFrontmatter
    renderPublish({}, { article: articleWithoutFrontmatter })
    await waitForButton('PR #14 を更新')
    const input = document.querySelector<HTMLTextAreaElement>('textarea')
    if (input === null) throw new Error('The frontmatter input is missing')

    expect(readFrontmatterInputState(input)).toEqual({
      value: 'title: {{ title }}\ndate: {{ date }}',
      description:
        '{{ title }} と {{ date }} は、書き出すときに記事のタイトルと日付に変わります。',
    })
  })

  it('checks the article automatically and shows only changed lines', async () => {
    let resolveFileResponse: ((response: Response) => void) | undefined
    pendingFileResponse = new Promise<Response>((resolve) => {
      resolveFileResponse = resolve
    })
    renderPublish()
    await waitForText('[role="status"]', '公開先と本文を比べています…')
    expect(document.querySelector('[role="status"]')?.textContent).toBe(
      '公開先と本文を比べています…',
    )
    expect(document.querySelector('[aria-label="公開先"]')).toBeNull()
    expect(document.querySelector('section[aria-label="PR"] > div')).toBeNull()
    act(() => {
      resolveFileResponse?.(Response.json(fileResponse()))
    })
    await waitForButton('PR #14 を更新')

    expect(getFileRequestCount()).toBe(1)
    expect(readDiffRows()).toEqual(['-Old body', '+# Sample body'])
    expect(buttonState('PR #14 を更新')).toEqual({
      label: 'PR #14 を更新',
      disabled: false,
    })
    expect(readPulls.mock.calls).toEqual([])
  })

  it('shows a matching open pull request with its file update time', async () => {
    fileResponses.push(
      response(fileResponse({ content: contentFor('# Sample body') })),
    )
    renderPublish()
    await waitForText(
      'section[aria-label="PR"] p',
      'PR #14 は本文と同じ内容です (08:16 に更新)。 内容を見る',
    )

    expect(
      document.querySelector('section[aria-label="PR"] p')?.textContent,
    ).toBe('PR #14 は本文と同じ内容です (08:16 に更新)。 内容を見る')
    expect(document.querySelector('[aria-label="差分"]')).toBeNull()
    expect(buttonState('内容を見る')).toEqual({
      label: '内容を見る',
      disabled: false,
    })
  })

  it('keeps the frontmatter editor mounted while MDX conversion is pending', async () => {
    const mdxDestination: ExportDestination = {
      ...destination,
      format: 'mdx',
    }
    fileResponses.push(
      response(fileResponse({ content: contentFor('# Sample body') })),
    )
    const rendered = renderPublish({}, { destinations: [mdxDestination] })
    await waitForButton('PR #14 を更新')
    const input = document.querySelector<HTMLTextAreaElement>('textarea')
    if (input === null) throw new Error('The frontmatter input is missing')
    input.focus()
    rendered.updateBody('## Updated body')
    expect(document.activeElement).toBe(input)
    expect(document.querySelector('textarea')).toBe(input)
    expect(input.value).toBe(articleFrontmatter)
    await waitForReact(() => {
      if (
        JSON.stringify(readDiffRows()) !==
        JSON.stringify(['-# Sample body', '+## Updated body', '+'])
      ) {
        throw new Error('Waiting for the converted body')
      }
    })
    expect(readDiffRows()).toEqual(['-# Sample body', '+## Updated body', '+'])
    expect(document.activeElement).toBe(input)
  })

  it('opens matching pull request contents and keeps edited input focus across the state change', async () => {
    fileResponses.push(
      response(fileResponse({ content: contentFor('# Sample body') })),
    )
    renderPublish()
    await waitForButton('内容を見る')
    await clickButton('内容を見る')

    const input = document.querySelector<HTMLTextAreaElement>('textarea')
    if (input === null) throw new Error('The frontmatter input is missing')
    input.focus()
    input.setSelectionRange(input.value.length, input.value.length)
    await act(async () => {
      await userEvent.type(input, '\nsummary: edited locally')
    })

    expect(document.activeElement).toBe(input)
    expect(input.selectionStart).toBe(input.value.length)
    expect(readDiffRows()).toEqual(['+summary: edited locally'])
    expect(buttonState('PR #14 を更新')).toEqual({
      label: 'PR #14 を更新',
      disabled: false,
    })
    expect(getFileRequestCount()).toBe(1)
  })

  it('uses the GitHub date for comparison while keeping the edited frontmatter value', async () => {
    fileResponses.push(
      response(
        fileResponse({
          content: contentFor(
            '# Sample body',
            'title: "Sample article"\ndate: "2031-01-02"',
          ),
        }),
      ),
    )
    renderPublish()
    await waitForButton('内容を見る')
    await clickButton('内容を見る')
    const input = document.querySelector<HTMLTextAreaElement>('textarea')
    if (input === null) throw new Error('The frontmatter input is missing')
    await fillTextbox(
      'frontmatter',
      'title: "Sample article"\ndate: "2026-01-15"\nsummary: "Local change"',
    )
    await waitForButton('PR #14 を更新')

    const expectedFrontmatter =
      'title: "Sample article"\ndate: "2026-01-15"\nsummary: "Local change"'
    expect(input.value).toBe(expectedFrontmatter)
    expect(readDiffRows()).toEqual(["+summary: 'Local change'"])
    expect(getFileRequestCount()).toBe(1)
    expect(settingsUpdates).toEqual([
      {
        id: 'sample-article',
        settings: { exportFrontmatter: expectedFrontmatter },
      },
    ])
  })

  it('keeps frontmatter markers while comparing their resolved values', async () => {
    const articleWithoutFrontmatter = { ...article }
    delete articleWithoutFrontmatter.exportFrontmatter
    const rendered = renderPublish({}, { article: articleWithoutFrontmatter })
    await waitForButton('PR #14 を更新')
    const input = document.querySelector<HTMLTextAreaElement>('textarea')
    if (input === null) throw new Error('The frontmatter input is missing')
    const templateFrontmatter = 'title: {{ title }}\ndate: {{ date }}'
    rendered.updateArticle({
      ...articleWithoutFrontmatter,
      title: 'Changed title',
    })
    await waitForReact(() => {
      if (!readDiffRows().some((row) => row.includes('Changed title'))) {
        throw new Error('Waiting for the resolved title in the difference')
      }
    })
    const editedFrontmatter = `${templateFrontmatter}\nsummary: notes`
    await fillTextbox('frontmatter', editedFrontmatter)

    expect(readTemplateEditState(input)).toEqual({
      frontmatter: editedFrontmatter,
      settingsUpdates: [
        {
          id: 'sample-article',
          settings: { exportFrontmatter: editedFrontmatter },
        },
      ],
      getFileRequestCount: 1,
    })
  })

  it('treats a date-only difference as the same content', async () => {
    fileResponses.push(
      response(
        fileResponse({
          content: contentFor(
            '# Sample body',
            'title: "Sample article"\ndate: 2031-01-02',
          ),
        }),
      ),
    )
    renderPublish()
    await waitForButton('内容を見る')

    expect(
      document.querySelector('section[aria-label="PR"] p')?.textContent,
    ).toBe('PR #14 は本文と同じ内容です (08:16 に更新)。 内容を見る')
    expect(readDiffRows()).toEqual([])
    expect(buttonState('PR #14 を更新')).toBeNull()
  })

  it('shows a publish action without a diff when only the slug differs', async () => {
    fileResponses.push(
      response(
        fileResponse({
          path: 'posts/older-entry.md',
          content: contentFor('# Sample body'),
        }),
      ),
    )
    renderPublish()
    await waitForButton('PR #14 を更新')

    expect(document.querySelector('[aria-label="差分"]')).toBeNull()
    expect(buttonState('PR #14 を更新')).toEqual({
      label: 'PR #14 を更新',
      disabled: false,
    })
  })

  it('reads the destination after a missing date is entered', async () => {
    const datedDestination: ExportDestination = {
      ...destination,
      path_template: 'posts/{date}-{slug}.md',
    }
    renderPublish(
      { exportFrontmatter: 'title: "Sample article"' },
      { destinations: [datedDestination] },
    )
    await waitForButton('PR を作成')
    expect(getFileRequestCount()).toBe(0)

    await fillTextbox(
      'frontmatter',
      'title: "Sample article"\ndate: "2026-01-15"',
    )
    await waitForButton('PR #14 を更新')

    expect(
      requests.filter(
        ({ method, url }) => method === 'GET' && !url.includes('/preview?'),
      ),
    ).toEqual([
      {
        method: 'GET',
        url: '/api/export/sample-site/articles/sample-article?slug=sample-entry&date=2026-01-15',
        body: null,
      },
    ])
  })

  it('does not fetch GitHub again while the article body or frontmatter changes', async () => {
    const rendered = renderPublish()
    await waitForButton('PR #14 を更新')
    const textarea = document.querySelector<HTMLTextAreaElement>('textarea')
    if (textarea === null) throw new Error('The frontmatter input is missing')
    await fillTextbox('frontmatter', `${articleFrontmatter}\nsummary: changed`)
    rendered.updateBody('# Updated body')
    await waitForReact(() => {
      if (readDiffRows().length < 2)
        throw new Error('Waiting for local comparison')
    })

    expect(getFileRequestCount()).toBe(1)
    expect(textarea.value).toBe(`${articleFrontmatter}\nsummary: changed`)
    expect(readDiffRows()).toEqual([
      '+summary: changed',
      '-Old body',
      '+# Updated body',
    ])
  })

  it('reads the selected destination when the publishing destination changes', async () => {
    const alternateDestination: ExportDestination = {
      ...destination,
      id: 'alternate-site',
      repository: 'example/notes',
      path_template: 'content/{slug}.md',
    }
    renderPublish({}, { destinations: [destination, alternateDestination] })
    await waitForButton('PR #14 を更新')
    await clickButton('変更')
    await act(async () => {
      await page.getByRole('combobox', { name: '公開先' }).click()
    })
    await act(async () => {
      await page.getByRole('option', { name: 'alternate-site' }).click()
    })
    await waitForReact(() => {
      if (getFileRequestCount() !== 2) {
        throw new Error('Waiting for the selected destination')
      }
    })

    expect(
      requests.filter(
        ({ method, url }) => method === 'GET' && !url.includes('/preview?'),
      ),
    ).toEqual([
      {
        method: 'GET',
        url: '/api/export/sample-site/articles/sample-article?slug=sample-entry',
        body: null,
      },
      {
        method: 'GET',
        url: '/api/export/alternate-site/articles/sample-article?slug=sample-entry',
        body: null,
      },
    ])
    expect(settingsUpdates).toEqual([
      {
        id: 'sample-article',
        settings: { exportDestinationId: 'alternate-site' },
      },
    ])
  })

  it('sends the same content shown in the diff and refreshes GitHub after publishing', async () => {
    const sentContent = contentFor('# Sample body')
    const previewDestination: ExportDestination = {
      ...destination,
      article_url_template: 'https://blog.example.test/posts/{slug}',
    }
    fileResponses.push(
      response(fileResponse()),
      response(
        fileResponse({ content: sentContent, sha: 'fictional-new-sha' }),
      ),
    )
    previewResponses.push(
      response({ preview: { status: 'building' } }),
      response({
        preview: {
          status: 'ready',
          url: 'https://preview.example.test/sample-entry',
        },
      }),
    )
    renderPublish({}, { destinations: [previewDestination] })
    await waitForButton('PR #14 を更新')
    await clickButton('PR #14 を更新')
    await waitForReact(() => {
      if (
        document.querySelector('section[aria-label="PR"] p')?.textContent !==
          'PR #14 は本文と同じ内容です (08:16 に更新)。 内容を見る' ||
        document.querySelector(
          'a[href="https://preview.example.test/sample-entry"]',
        ) === null
      ) {
        throw new Error('Waiting for the refreshed pull request state')
      }
    })

    expect(requests).toEqual([
      {
        method: 'GET',
        url: '/api/export/sample-site/articles/sample-article?slug=sample-entry',
        body: null,
      },
      {
        method: 'GET',
        url: '/api/export/sample-site/articles/sample-article/preview?slug=sample-entry',
        body: null,
      },
      {
        method: 'POST',
        url: '/api/export/sample-site/articles/sample-article',
        body: {
          slug: 'sample-entry',
          content: sentContent,
          sha: 'fictional-old-sha',
        },
      },
      {
        method: 'GET',
        url: '/api/export/sample-site/articles/sample-article?slug=sample-entry',
        body: null,
      },
      {
        method: 'GET',
        url: '/api/export/sample-site/articles/sample-article/preview?slug=sample-entry',
        body: null,
      },
    ])
    expect(reloadPulls.mock.calls).toEqual([[]])
    expect(settingsUpdates.map(({ settings }) => settings)).toEqual([])
  })

  it('sends resolved title and date values while keeping the saved template', async () => {
    const templateFrontmatter = 'title: {{ title }}\ndate: {{ date }}'
    const resolvedContent = prependArticleFrontmatter(
      'title: "Sample article"\ndate: "2026-01-15"',
      '# Sample body',
    )
    const templatedArticle: Article = {
      ...article,
      exportFrontmatter: templateFrontmatter,
    }
    fileResponses.push(
      response(
        fileResponse({
          content: contentFor(
            'Old body',
            'title: "Sample article"\ndate: "2026-01-15"',
          ),
        }),
      ),
      response(fileResponse({ content: resolvedContent })),
    )
    renderPublish({}, { article: templatedArticle })
    await waitForButton('PR #14 を更新')
    const input = document.querySelector<HTMLTextAreaElement>('textarea')
    if (input === null) throw new Error('The frontmatter input is missing')
    await clickButton('PR #14 を更新')
    await waitForText(
      'section[aria-label="PR"] p',
      'PR #14 は本文と同じ内容です (08:16 に更新)。 内容を見る',
    )

    expect(readTemplatePublishState(input)).toEqual({
      post: {
        method: 'POST',
        url: '/api/export/sample-site/articles/sample-article',
        body: {
          slug: 'sample-entry',
          content: resolvedContent,
          sha: 'fictional-old-sha',
        },
      },
      frontmatter: templateFrontmatter,
      settingsUpdates: [],
    })
  })

  it('shows a retryable error when the pull request update fails', async () => {
    postResponses.push(response({ error: 'server failed' }, 500))
    renderPublish()
    await waitForButton('PR #14 を更新')
    await clickButton('PR #14 を更新')
    await waitForText(
      '[role="alert"]',
      'PR を作成できませんでした: server failed',
    )

    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'PR を作成できませんでした: server failed',
    )
    expect(buttonState('PR #14 を更新')).toEqual({
      label: 'PR #14 を更新',
      disabled: false,
    })
    expect(requests.filter(({ method }) => method === 'POST')).toEqual([
      {
        method: 'POST',
        url: '/api/export/sample-site/articles/sample-article',
        body: {
          slug: 'sample-entry',
          content: contentFor('# Sample body'),
          sha: 'fictional-old-sha',
        },
      },
    ])
  })

  it('refreshes the latest file after a 409 and shows the new difference', async () => {
    fileResponses.push(
      response(fileResponse()),
      response(fileResponse({ content: contentFor('Concurrent body') })),
    )
    postResponses.push(response({ error: 'The file changed.' }, 409))
    renderPublish()
    await waitForButton('PR #14 を更新')
    await clickButton('PR #14 を更新')
    await waitForText(
      '[role="alert"]',
      '公開先のファイルが変更されています。最新の差分を取り直しました。',
    )

    expect(getFileRequestCount()).toBe(2)
    expect(requests.filter(({ method }) => method === 'POST')).toEqual([
      {
        method: 'POST',
        url: '/api/export/sample-site/articles/sample-article',
        body: {
          slug: 'sample-entry',
          content: contentFor('# Sample body'),
          sha: 'fictional-old-sha',
        },
      },
    ])
    expect(readDiffRows()).toEqual(['-Concurrent body', '+# Sample body'])
    expect(buttonState('PR #14 を更新')).toEqual({
      label: 'PR #14 を更新',
      disabled: false,
    })
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      '公開先のファイルが変更されています。最新の差分を取り直しました。',
    )
  })

  it('keeps the latest slug response when an older read finishes later', async () => {
    let resolveFirstSlugResponse: ((response: Response) => void) | undefined
    fileResponses.push(
      response(fileResponse()),
      response(
        fileResponse({
          path: 'posts/latest-entry.md',
          content: contentFor('Latest remote body'),
          sha: 'fictional-latest-sha',
        }),
      ),
    )
    renderPublish()
    await waitForButton('PR #14 を更新')

    pendingFileResponse = new Promise<Response>((resolve) => {
      resolveFirstSlugResponse = resolve
    })
    await clickButton('slug を変更')
    await fillTextbox('slug', 'earlier-entry')
    await act(async () => userEvent.keyboard('{Enter}'))
    await waitForReact(() => {
      if (getFileRequestCount() !== 2)
        throw new Error('Waiting for the first slug read')
    })

    await clickButton('slug を変更')
    await fillTextbox('slug', 'latest-entry')
    await act(async () => userEvent.keyboard('{Enter}'))
    await waitForReact(() => {
      if (
        getFileRequestCount() !== 3 ||
        readDiffRows()[0] !== '-Latest remote body'
      ) {
        throw new Error('Waiting for the latest slug read')
      }
    })
    act(() => {
      resolveFirstSlugResponse?.(
        Response.json(
          fileResponse({
            path: 'posts/earlier-entry.md',
            content: contentFor('Stale remote body'),
            sha: 'fictional-stale-sha',
          }),
        ),
      )
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(readDiffRows()).toEqual(['-Latest remote body', '+# Sample body'])
    fileResponses.push(
      response(
        fileResponse({
          path: 'posts/latest-entry.md',
          content: contentFor('# Sample body'),
          sha: 'fictional-published-sha',
        }),
      ),
    )
    await clickButton('PR #14 を更新')
    await waitForReact(() => {
      if (requests.filter(({ method }) => method === 'POST').length !== 1) {
        throw new Error('Waiting for the pull request update')
      }
    })

    expect(requests.filter(({ method }) => method === 'POST')).toEqual([
      {
        method: 'POST',
        url: '/api/export/sample-site/articles/sample-article',
        body: {
          slug: 'latest-entry',
          content: contentFor('# Sample body'),
          sha: 'fictional-latest-sha',
        },
      },
    ])
    expect(settingsUpdates).toEqual([
      { id: 'sample-article', settings: { exportSlug: 'earlier-entry' } },
      { id: 'sample-article', settings: { exportSlug: 'latest-entry' } },
    ])
  })

  it('clears the 409 message when the refreshed file already matches', async () => {
    const sentContent = contentFor('# Sample body')
    fileResponses.push(
      response(fileResponse()),
      response(fileResponse({ content: sentContent })),
    )
    postResponses.push(response({ error: 'The file changed.' }, 409))
    renderPublish()
    await waitForButton('PR #14 を更新')
    await clickButton('PR #14 を更新')
    await waitForReact(() => {
      if (getFileRequestCount() !== 2)
        throw new Error('Waiting for the refreshed file')
    })

    expect(
      document.querySelector('[role="alert"]')?.textContent ?? null,
    ).toBeNull()
    expect(
      document.querySelector('section[aria-label="PR"] p')?.textContent,
    ).toBe('PR #14 は本文と同じ内容です (08:16 に更新)。 内容を見る')
    expect(getFileRequestCount()).toBe(2)
  })

  it('preserves the date in the existing path when the slug changes', async () => {
    const datedDestination: ExportDestination = {
      ...destination,
      path_template: 'posts/{date}-{slug}.md',
    }
    fileResponses.push(
      response(
        fileResponse({
          path: 'posts/2031-01-02-sample-entry.md',
          content: contentFor(
            '# Sample body',
            'title: "Sample article"\ndate: 2031-01-02',
          ),
        }),
      ),
      response(
        fileResponse({
          path: 'posts/2031-01-02-other-entry.md',
          content: contentFor(
            '# Sample body',
            'title: "Sample article"\ndate: 2031-01-02',
          ),
        }),
      ),
    )
    renderPublish({}, { destinations: [datedDestination] })
    await waitForButton('内容を見る')
    await clickButton('内容を見る')
    await clickButton('slug を変更')
    await fillTextbox('slug', 'other-entry')
    await act(async () => userEvent.keyboard('{Enter}'))
    await waitForReact(() => {
      if (getFileRequestCount() !== 2)
        throw new Error('Waiting for the slug refresh')
    })

    expect(
      requests.filter(
        ({ method, url }) => method === 'GET' && !url.includes('/preview?'),
      ),
    ).toEqual([
      {
        method: 'GET',
        url: '/api/export/sample-site/articles/sample-article?slug=sample-entry&date=2032-04-09',
        body: null,
      },
      {
        method: 'GET',
        url: '/api/export/sample-site/articles/sample-article?slug=other-entry&date=2031-01-02',
        body: null,
      },
    ])
    expect(settingsUpdates).toEqual([
      { id: 'sample-article', settings: { exportSlug: 'other-entry' } },
    ])
  })

  it('sends the path date from the existing article file', async () => {
    const datedDestination: ExportDestination = {
      ...destination,
      path_template: 'posts/{date}/{slug}.md',
    }
    fileResponses.push(
      response(
        fileResponse({
          path: 'posts/2031-01-02/sample-entry.md',
          content: contentFor(
            'Old body',
            'title: "Sample article"\ndate: 2032-04-09',
          ),
          sha: 'fictional-dated-sha',
        }),
      ),
      response(
        fileResponse({
          path: 'posts/2031-01-02/sample-entry.md',
          content: contentFor(
            '# Sample body',
            'title: "Sample article"\ndate: 2031-01-02',
          ),
          sha: 'fictional-dated-sha',
        }),
      ),
    )
    renderPublish({}, { destinations: [datedDestination] })
    await waitForButton('PR #14 を更新')
    await clickButton('PR #14 を更新')
    await waitForText(
      'section[aria-label="PR"] p',
      'PR #14 は本文と同じ内容です (08:16 に更新)。 内容を見る',
    )

    expect(requests.filter(({ method }) => method === 'POST')).toEqual([
      {
        method: 'POST',
        url: '/api/export/sample-site/articles/sample-article',
        body: {
          date: '2031-01-02',
          slug: 'sample-entry',
          content: contentFor(
            '# Sample body',
            'title: "Sample article"\ndate: 2031-01-02',
          ),
          sha: 'fictional-dated-sha',
        },
      },
    ])
  })

  it('shows the initial server error and retries the article read', async () => {
    fileResponses.push(
      response({ error: 'server failed' }, 500),
      response(fileResponse()),
    )
    renderPublish()
    await waitForText('[role="alert"]', '! 公開先を読み込めませんでした。')
    const failed = document.querySelector('[aria-label="PR"]')?.textContent
    await clickButton('もう一度確認する')
    await waitForButton('PR #14 を更新')

    expect(failed).toBe('! 公開先を読み込めませんでした。もう一度確認する')
    expect(getFileRequestCount()).toBe(2)
    expect(
      document.querySelector('[role="alert"]')?.textContent ?? null,
    ).toBeNull()
  })

  it('uses the generic check error when GitHub cannot be reached', async () => {
    fileResponses.push({ error: new Error('network unavailable') })
    renderPublish()
    await waitForText('[role="alert"]', '! 公開先を確認できませんでした。')

    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      '! 公開先を確認できませんでした。',
    )
    expect(buttonState('もう一度確認する')).toEqual({
      label: 'もう一度確認する',
      disabled: false,
    })
    expect(
      document.querySelector('section[aria-label="PR"] > div > span'),
    ).toBeNull()
  })

  it('disables publishing while the slug is invalid', async () => {
    renderPublish({ exportSlug: 'invalid slug' })
    await waitForButton('PR を作成')

    expect(getFileRequestCount()).toBe(0)
    expect(
      [...document.querySelectorAll('[role="alert"]')].map(
        ({ textContent }) => textContent,
      ),
    ).toEqual(['! 英数字と . _ - だけを使えます。先頭は英数字にしてください。'])
    expect(buttonState('PR を作成')).toEqual({
      label: 'PR を作成',
      disabled: true,
    })
  })

  it('disables publishing when a date-based path has no readable date', async () => {
    const datedDestination: ExportDestination = {
      ...destination,
      path_template: 'posts/{date}-{slug}.md',
    }
    renderPublish(
      { exportFrontmatter: 'title: "Sample article"' },
      { destinations: [datedDestination] },
    )
    await waitForButton('PR を作成')

    expect(getFileRequestCount()).toBe(0)
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      '! date を 2026-11-06 の形にしてください。ファイル名の日付に使います。',
    )
    expect(buttonState('PR を作成')).toEqual({
      label: 'PR を作成',
      disabled: true,
    })
  })

  it('stops polling after the preview becomes ready', async () => {
    const previewDestination: ExportDestination = {
      ...destination,
      article_url_template: 'https://blog.example.test/posts/{slug}',
    }
    previewResponses.push(
      response({ preview: { status: 'building' } }),
      response({
        preview: {
          status: 'ready',
          url: 'https://preview.example.test/sample-entry',
        },
      }),
    )
    renderPublish({}, { destinations: [previewDestination] })
    await waitForButton('PR #14 を更新')
    await waitForButton('◐ preview を作成中')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000)
    })
    await waitForReact(() => {
      if (
        !document.querySelector(
          'a[href="https://preview.example.test/sample-entry"]',
        )
      ) {
        throw new Error('Waiting for the preview link')
      }
    })
    const previewLinkTarget = document.querySelector<HTMLAnchorElement>(
      'a[href="https://preview.example.test/sample-entry"]',
    )?.target
    const successCopy = [...document.querySelectorAll('p')]
      .map(({ textContent }) => textContent)
      .find((text) =>
        text.includes('preview は、いま PR に入っている内容です。'),
      )
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000)
    })

    expect(requests.filter(({ url }) => url.includes('/preview?'))).toEqual([
      {
        method: 'GET',
        url: '/api/export/sample-site/articles/sample-article/preview?slug=sample-entry',
        body: null,
      },
      {
        method: 'GET',
        url: '/api/export/sample-site/articles/sample-article/preview?slug=sample-entry',
        body: null,
      },
    ])
    expect(previewLinkTarget).toBe('_blank')
    expect(successCopy).toBe('preview は、いま PR に入っている内容です。')
    expect(requests.length).toBe(3)
  })

  it('stops polling after the publishing screen closes during a preview build', async () => {
    const previewDestination: ExportDestination = {
      ...destination,
      article_url_template: 'https://blog.example.test/posts/{slug}',
    }
    previewResponses.push(response({ preview: { status: 'building' } }))
    renderPublish({}, { destinations: [previewDestination] })
    await waitForButton('◐ preview を作成中')
    act(() => root?.unmount())
    root = undefined
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000)
    })

    expect(requests.filter(({ url }) => url.includes('/preview?'))).toEqual([
      {
        method: 'GET',
        url: '/api/export/sample-site/articles/sample-article/preview?slug=sample-entry',
        body: null,
      },
    ])
    expect(requests.length).toBe(2)
  })

  it('shows no preview controls when the preview API returns null', async () => {
    const previewDestination: ExportDestination = {
      ...destination,
      article_url_template: 'https://blog.example.test/posts/{slug}',
    }
    previewResponses.push(response({ preview: null }))
    renderPublish({}, { destinations: [previewDestination] })
    await waitForButton('PR #14 を更新')
    await waitForReact(() => {
      if (
        requests.filter(({ url }) => url.includes('/preview?')).length !== 1
      ) {
        throw new Error('Waiting for the preview response')
      }
    })

    expect(requests.filter(({ url }) => url.includes('/preview?'))).toEqual([
      {
        method: 'GET',
        url: '/api/export/sample-site/articles/sample-article/preview?slug=sample-entry',
        body: null,
      },
    ])
    expect(
      [...document.querySelectorAll('button, a, p')]
        .map(({ textContent }) => textContent)
        .filter((text) => text.includes('preview')),
    ).toEqual([])
  })

  it('keeps the last preview state when a preview refresh fails', async () => {
    const previewDestination: ExportDestination = {
      ...destination,
      article_url_template: 'https://blog.example.test/posts/{slug}',
    }
    previewResponses.push(
      response({ preview: { status: 'building' } }),
      response({ error: 'preview check failed' }, 500),
    )
    renderPublish({}, { destinations: [previewDestination] })
    await waitForButton('◐ preview を作成中')
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000)
    })
    await waitForReact(() => {
      if (
        requests.filter(({ url }) => url.includes('/preview?')).length !== 2
      ) {
        throw new Error('Waiting for the failed preview refresh')
      }
    })

    expect(requests.filter(({ url }) => url.includes('/preview?'))).toEqual([
      {
        method: 'GET',
        url: '/api/export/sample-site/articles/sample-article/preview?slug=sample-entry',
        body: null,
      },
      {
        method: 'GET',
        url: '/api/export/sample-site/articles/sample-article/preview?slug=sample-entry',
        body: null,
      },
    ])
    expect(buttonState('◐ preview を作成中')).toEqual({
      label: '◐ preview を作成中',
      disabled: true,
    })
    expect(
      document.querySelector('[role="alert"]')?.textContent ?? null,
    ).toBeNull()
  })

  it('uses the merged pull request from the article file response', async () => {
    fileResponses.push(
      response(
        fileResponse({
          content: contentFor('# Sample body'),
          pull_request: mergedPull,
        }),
      ),
    )
    renderPublish()
    await waitForReact(() => {
      if (
        document.querySelector('section[aria-label="PR"] p')?.textContent !==
        'PR #14 をマージしました。'
      ) {
        throw new Error('Waiting for the merged article PR')
      }
    })

    expect(
      document.querySelector('section[aria-label="PR"] p')?.textContent,
    ).toBe('PR #14 をマージしました。')
    expect(readPulls.mock.calls).toEqual([])
    expect(
      document.querySelector('section[aria-label="PR"] > div > span')
        ?.textContent,
    ).toBe('✓')
  })

  it('creates a new pull request when the published pull request is merged', async () => {
    fileResponses.push(response(fileResponse({ pull_request: mergedPull })))
    renderPublish()
    await waitForButton('PR を作成')

    expect(buttonState('PR を作成')).toEqual({
      label: 'PR を作成',
      disabled: false,
    })
    expect(buttonState('PR #14 を更新')).toBeNull()
  })
})
