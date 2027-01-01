import '#index.css'

import { err, errAsync, ok, okAsync } from 'neverthrow'
import { act, type Dispatch, type SetStateAction, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import * as Y from 'yjs'

import {
  type ArticlePublication,
  publicationDateTime,
} from '#article/article-publication'
import { setBody } from '#article/body'
import { listEvidence } from '#article/evidence'
import { exportArticleBody, prependArticleFrontmatter } from '#article/export'
import { addMemo, listMemos } from '#article/memos'
import { listPendingProposalSuggestions } from '#article/proposals'
import { ArticlePublishContainer } from '#components/article-publish-container'
import { ArticlePublishView } from '#components/article-publish-view'
import type { ArticlePublishViewProps } from '#components/article-publish-view.types'
import type { ArticlePulls } from '#hooks/use-article-pulls'
import type {
  ArticleFileResponse,
  ExportDestination,
} from '#lib/article-export-api'
import { isRecord } from '#lib/guards'
import type { Article, SyncClientApi } from '#lib/sync-client'
import { SyncClientError } from '#lib/sync-client-errors'

const exportFailure = vi.hoisted(() => ({ active: false }))
const bodySpellingDelay = vi.hoisted(() => ({
  promise: undefined as Promise<string> | undefined,
  started: false,
}))
const bodyCompareDelay = vi.hoisted(() => ({
  promise: undefined as Promise<void> | undefined,
  resolve: undefined as (() => void) | undefined,
  started: false,
}))

vi.mock('#article/export', async (importOriginal) => {
  const original = await importOriginal<typeof import('#article/export')>()
  return {
    ...original,
    exportArticleBody: (
      ...args: Parameters<typeof original.exportArticleBody>
    ) =>
      exportFailure.active
        ? errAsync(new Error('MDX 形式に変換できませんでした。'))
        : original.exportArticleBody(...args),
  }
})

vi.mock('#article/preserve-destination-spelling', async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import('#article/preserve-destination-spelling')
    >()
  return {
    ...original,
    preserveMdxBodySpelling: (
      ...args: Parameters<typeof original.preserveMdxBodySpelling>
    ) => {
      if (bodySpellingDelay.promise !== undefined) {
        bodySpellingDelay.started = true
        return bodySpellingDelay.promise
      }
      return original.preserveMdxBodySpelling(...args)
    },
  }
})

vi.mock('#article/article-publish-import/body', async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import('#article/article-publish-import/body')
    >()
  return {
    ...original,
    compareArticlePublishBodies: (
      ...args: Parameters<typeof original.compareArticlePublishBodies>
    ) => {
      const comparison = original.compareArticlePublishBodies(...args)
      if (bodyCompareDelay.promise === undefined) return comparison
      bodyCompareDelay.started = true
      return bodyCompareDelay.promise.then(() => comparison)
    },
  }
})

type ArticleExportSettings = Parameters<
  SyncClientApi['updateArticleExportSettings']
>[1]

type MockResponse =
  | { status: number; payload: unknown }
  | { status: number; body: string }
  | { error: Error }

let root: Root | undefined
const ogpImageObservers: MutationObserver[] = []
let doc: Y.Doc | undefined
let requests: Array<{ method: string; url: string; body: unknown }> = []
let fileResponses: MockResponse[] = []
let previewResponses: MockResponse[] = []
let postResponses: MockResponse[] = []
let ogpResponses: MockResponse[] = []
let settingsUpdates: Array<{ id: string; settings: ArticleExportSettings }> = []
let titleUpdates: Array<{ id: string; title: string }> = []
let sharedArticleRecords: Array<{
  id: string
  destinationId: string
  pullRequestUrl: string | null
  content: string
}> = []
let pendingFileResponse: Promise<Response> | undefined
let pendingPublicationResponse: Promise<Response> | undefined
let pendingPostResponse: Promise<Response> | undefined
let resolvePostResponse: ((response: Response) => void) | undefined
let pendingPreviewResponse: Promise<Response> | undefined
let pendingOgpResponse: Promise<Response> | undefined
let settingsUpdateError: SyncClientError | undefined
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

function publicationState(
  overrides: Partial<ArticlePublication> = {},
): ArticlePublication {
  return {
    destination_id: 'sample-site',
    pull_number: 14,
    pull_url: openPull.url,
    slug: 'sample-entry',
    date_to_apply: '2032-04-09T05:16:00+09:00',
    path: 'posts/2032-04-09-sample-entry.md',
    article_paths: ['posts/2032-04-09-sample-entry.md'],
    is_update: false,
    source_sha: 'fictional-source-sha',
    desired_content_sha256: 'fictional-content-sha256',
    started_at: 1_965_000_000_000,
    confirmed_commit: null,
    status: 'running',
    stage: 'reflection',
    checks_done: 0,
    checks_total: 0,
    waiting_for_generated_commits: false,
    failure: null,
    ...overrides,
  }
}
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

function withoutPreviewOgpRequest(value: string | undefined) {
  if (value === undefined) return null
  const url = new URL(value)
  url.searchParams.delete('preview_ogp_request')
  return url.toString()
}

function dispatchOgpImageEventOnInsert(eventName: 'error' | 'load', count = 1) {
  const imageUrls: string[] = []
  const processed = new WeakSet<HTMLImageElement>()
  const observer = new MutationObserver(() => {
    const image = document.querySelector<HTMLImageElement>('img[alt=""]')
    if (image === null || processed.has(image)) return
    processed.add(image)
    imageUrls.push(image.src)
    act(() => {
      image.dispatchEvent(new Event(eventName))
    })
    if (imageUrls.length === count) observer.disconnect()
  })
  observer.observe(document.body, { childList: true, subtree: true })
  ogpImageObservers.push(observer)
  return {
    imageUrls,
  }
}

function summarizePreviewImageRefresh(
  first: string | undefined,
  second: string | undefined,
) {
  return {
    firstImageUrl: withoutPreviewOgpRequest(first),
    secondImageUrl: withoutPreviewOgpRequest(second),
    refreshIdsDiffer:
      first === undefined ||
      second === undefined ||
      new URL(first).searchParams.get('preview_ogp_request') !==
        new URL(second).searchParams.get('preview_ogp_request'),
  }
}

function ogpResponse(image: string | null, available = true) {
  return response({
    available,
    description: null,
    final_url: 'https://preview.example.test/sample-entry',
    image,
    title: null,
  })
}

function renderPublish(
  settings: Partial<Article> = {},
  options: {
    article?: Article
    destinations?: ExportDestination[]
    body?: string
    baselineContent?: string | null | undefined
    onBack?: () => void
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
  const firstFileResponse = fileResponses[0]
  const firstRemoteArticle =
    firstFileResponse !== undefined &&
    'payload' in firstFileResponse &&
    isRecord(firstFileResponse.payload)
      ? firstFileResponse.payload
      : undefined
  const firstPullRequest = firstRemoteArticle?.['pull_request']
  const initialPullRequestUrl =
    firstPullRequest === null
      ? null
      : isRecord(firstPullRequest) &&
          typeof firstPullRequest['url'] === 'string'
        ? firstPullRequest['url']
        : openPull.url
  const firstRemoteContent = firstRemoteArticle?.['content']
  const initialBaselineContent =
    'baselineContent' in options
      ? options.baselineContent
      : typeof firstRemoteContent === 'string'
        ? firstRemoteContent
        : contentFor('Old body')
  if (initialBaselineContent !== undefined && initialBaselineContent !== null) {
    const destinationIds = new Set([
      ...currentDestinations.map(({ id }) => id),
      ...(initialArticle.exportDestinationId === undefined
        ? []
        : [initialArticle.exportDestinationId]),
    ])
    const records = currentDoc.getMap<string>('lastSharedArticles')
    for (const destinationId of destinationIds) {
      records.set(
        JSON.stringify([destinationId, initialPullRequestUrl]),
        initialBaselineContent,
      )
    }
  }
  const client: SyncClientApi = {
    start: () => okAsync(undefined),
    getArticleIndexState: () => 'synced',
    openDocument: () => ok(currentDoc),
    createArticle: () => ok(article),
    duplicateArticle: () => okAsync(article),
    trashArticle: () => ok(undefined),
    restoreArticle: () => ok(undefined),
    updateArticleTitle: (_id, title) => {
      titleUpdates.push({ id: _id, title })
      setArticleState?.((currentArticle) => ({ ...currentArticle, title }))
      return ok(undefined)
    },
    updateArticleExportSettings: (id, nextSettings) => {
      settingsUpdates.push({ id, settings: nextSettings })
      if (settingsUpdateError !== undefined) return err(settingsUpdateError)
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
        if ('exportFrontmatter' in nextSettings) {
          if (nextSettings.exportFrontmatter === undefined) {
            delete nextArticle.exportFrontmatter
          } else {
            nextArticle.exportFrontmatter = nextSettings.exportFrontmatter
          }
        }
        return nextArticle
      })
      return ok(undefined)
    },
    recordSharedArticle: (id, destinationId, pullRequestUrl, content) => {
      sharedArticleRecords.push({ id, destinationId, pullRequestUrl, content })
      return ok(undefined)
    },
    listArticles: () => [article],
    isLoadingLocalCopy: () => false,
    readArticleBody: () => '',
    getArticleSummary: () => undefined,
    getStatus: () => undefined,
    getSyncedAt: () => undefined,
    hasContent: () => true,
    reconnect: () => {},
    getConnectionFailureCount: () => 0,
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
        onBackToArticle={options.onBack ?? (() => {})}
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
  return Promise.resolve(
    'body' in entry
      ? new Response(entry.body, { status: entry.status })
      : Response.json(entry.payload, { status: entry.status }),
  )
}

function getFileRequestCount() {
  return requests.filter(
    ({ method, url }) => method === 'GET' && !url.includes('/preview?'),
  ).length
}

function getPublishRequestCount() {
  return requests.filter(
    ({ method, url }) =>
      method === 'POST' &&
      url === '/api/export/sample-site/articles/sample-article',
  ).length
}

function readDiffRows() {
  return [
    ...document.querySelectorAll<HTMLElement>(
      '[aria-label="差分"] > div:nth-child(2) > div',
    ),
  ].map(({ textContent }) => textContent)
}

function readImportNoticeState() {
  const notice = document.querySelector<HTMLElement>(
    'section[aria-label="公開先からの変更"]',
  )
  if (notice === null) return null
  return {
    labels: [...notice.querySelectorAll('h4')].map(
      ({ textContent }) => textContent,
    ),
    choices: [
      ...notice.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
    ].map((button) => ({
      label: button.getAttribute('aria-label'),
      checked: button.getAttribute('aria-checked'),
    })),
    importButton: buttonState('本文に取り込む'),
  }
}

function readImportExpansionState() {
  const notice = document.querySelector<HTMLElement>(
    'section[aria-label="公開先からの変更"]',
  )
  const githubChoice = notice?.querySelector(
    '[aria-label="GitHub の内容を残す"]',
  )
  const expansionButton =
    githubChoice?.parentElement?.querySelector<HTMLButtonElement>(
      'button[aria-expanded]',
    )
  const buttonText = expansionButton?.textContent ?? null
  return {
    buttonLabel:
      buttonText === null
        ? null
        : buttonText.replace(/残りの \d+ 行を見る/u, '残りの N 行を見る'),
    expanded: expansionButton?.getAttribute('aria-expanded') ?? null,
    clamped: githubChoice?.querySelector('.line-clamp-6') !== null,
    expansionInsideCard:
      githubChoice?.parentElement?.contains(expansionButton ?? null) ?? false,
  }
}

function readImportDiffState(title: string) {
  const section = document.querySelector<HTMLElement>(
    `section[aria-label="${title}"]`,
  )
  if (section === null) return null
  return {
    summary: section.querySelector(':scope > div > span')?.textContent ?? null,
    rows: [...section.querySelectorAll(':scope > div:last-child > div')].map(
      (row) => ({
        marker:
          row.querySelector('span[aria-hidden="true"]')?.textContent ?? null,
        text:
          row.querySelector('span:not([aria-hidden="true"])')?.textContent ??
          null,
      }),
    ),
  }
}

function readPublishedSlugState() {
  return {
    button: buttonState('PR #14 を更新'),
    slugRow: document
      .querySelector('section[aria-label="PR"] dl')
      ?.children.item(2)?.textContent,
    destinationChange: buttonState('変更'),
  }
}

function buttonState(label: string) {
  const button = buttonElement(label)
  return button === undefined ? null : { label, disabled: button.disabled }
}

function buttonBorderColor(label: string) {
  const button = buttonElement(label)
  return button === undefined ? null : getComputedStyle(button).borderTopColor
}

function readArticleChangedPublicationState() {
  const section = document.querySelector('section[aria-label="本番公開"]')
  return {
    articleChanged: document.querySelector('[role="alert"]')?.textContent,
    box: [...(section?.querySelectorAll('p') ?? [])].find(
      ({ textContent }) => textContent === 'PR は残っています。',
    )?.textContent,
    instruction: [...(section?.querySelectorAll('p') ?? [])].find(
      ({ textContent }) => textContent.endsWith('もう一度公開してください。'),
    )?.textContent,
    publishButton: buttonState('本番公開する'),
    retryButton: buttonState('もう一度公開する'),
    postCount: requests.filter(({ url }) => url.endsWith('/publication'))
      .length,
  }
}

function readPublicationRetryState() {
  return {
    retry: buttonState('もう一度公開する'),
    message: document.querySelector('[role="alert"]')?.textContent,
    publicationPosts: requests.filter(({ url }) => url.endsWith('/publication'))
      .length,
  }
}

function readRejectedPublicationState() {
  const section = document.querySelector('section[aria-label="本番公開"]')
  return {
    step: section?.querySelector('span')?.textContent ?? null,
    heading: section?.querySelector('h2')?.textContent ?? null,
    paragraphs: [...(section?.querySelectorAll('p') ?? [])].map(
      ({ textContent }) => textContent,
    ),
    details: [...(section?.querySelectorAll('dl') ?? [])].map(
      ({ textContent }) => textContent,
    ),
    buttons: [...(section?.querySelectorAll('button') ?? [])].map(
      ({ textContent }) => textContent,
    ),
    publish: buttonState('本番公開する'),
    retry: buttonState('もう一度公開する'),
    files: getFileRequestCount(),
  }
}

function readPublicationAvailabilityState() {
  return {
    rejection: document.querySelector('[role="alert"]')?.textContent ?? null,
    publish: buttonState('本番公開する'),
    update: buttonState('PR #14 を更新'),
    files: getFileRequestCount(),
  }
}

function readPublicationActionsState() {
  return {
    rejection: document.querySelector('[role="alert"]')?.textContent ?? null,
    publish: buttonState('本番公開する'),
    retry: buttonState('もう一度公開する'),
  }
}

function readRunningPublicationState() {
  return {
    prMark: document.querySelector('section[aria-label="PR"] > div > span')
      ?.textContent,
    publish: buttonState('本番公開する'),
    progress: document.querySelector('section[aria-label="本番公開"]')
      ?.textContent,
    posts: requests.filter(({ url }) => url.endsWith('/publication')).length,
  }
}

function buttonElement(label: string) {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) =>
      button.textContent === label ||
      button.getAttribute('aria-label') === label,
  )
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

function expectState<T>(actual: T, expected: T) {
  expect(actual).toEqual(expected)
}

async function clickButton(name: string) {
  await act(async () => {
    await page.getByRole('button', { exact: true, name }).click()
  })
}

async function clickRadio(name: string) {
  await act(async () => {
    await page.getByRole('radio', { exact: true, name }).click()
  })
}

async function fillTextbox(name: string, value: string) {
  await act(async () => {
    await userEvent.fill(page.getByRole('textbox', { name }), value)
  })
}

async function waitForReact(callback: () => void, timeout = 1000) {
  await vi.waitFor(callback, { timeout })
}

function readPublicationMessage() {
  return (
    document.querySelector('section[aria-label="PR"]')?.parentElement
      ?.previousElementSibling?.textContent ?? null
  )
}

function readPublicationDetails() {
  return [
    ...document.querySelectorAll('section[aria-label="本番公開"] dt'),
  ].map((label) => ({
    label: label.textContent,
    value: label.nextElementSibling?.textContent,
    href:
      label.nextElementSibling
        ?.querySelector<HTMLAnchorElement>('a')
        ?.getAttribute('href') ?? null,
  }))
}

async function waitForButton(name: string, timeout?: number) {
  await waitForReact(() => {
    if (buttonState(name) === null) throw new Error(`Waiting for ${name}`)
  }, timeout)
}

async function waitForButtonFocus(name: string) {
  await waitForReact(() => {
    const button = buttonElement(name)
    if (button === undefined || document.activeElement !== button) {
      throw new Error(`Waiting for ${name} to receive focus`)
    }
  })
}

async function waitForPreviewPolling(expectedTimerCount = 1) {
  await waitForReact(() => {
    if (vi.getTimerCount() !== expectedTimerCount) {
      throw new Error(
        `Waiting for ${String(expectedTimerCount)} preview polling timers`,
      )
    }
  })
}

async function renderPublishedDatedArticle(
  exportFrontmatter = 'title: {{ title }}\ndate: {{ date }}',
  frontmatterFields: ExportDestination['frontmatter_fields'] = [],
) {
  const datedDestination: ExportDestination = {
    ...destination,
    path_template: 'posts/{date}-{slug}.md',
  }
  const publishedDate = '2031-01-02T14:05:00+09:00'
  fileResponses.push(
    response(
      fileResponse({
        path: 'posts/2034-08-09-changed-entry.md',
        content: contentFor(
          'Old body',
          'title: "Sample article"\ndate: 2034-08-09',
        ),
        published: {
          path: 'posts/2031-01-02-sample-entry.md',
          date: publishedDate,
        },
      }),
    ),
    response(
      fileResponse({
        path: 'posts/2031-01-02-sample-entry.md',
        content: contentFor(
          '# Sample body',
          `title: "Edited article"\ndate: ${publishedDate}`,
        ),
        published: {
          path: 'posts/2031-01-02-sample-entry.md',
          date: publishedDate,
        },
      }),
    ),
  )
  const screen = renderPublish(
    {},
    {
      article: {
        ...article,
        exportFrontmatter,
      },
      destinations: [
        { ...datedDestination, frontmatter_fields: frontmatterFields },
      ],
    },
  )
  await waitForButton('PR #14 を更新')
  return {
    publishedDate,
    updateArticle: (value: Article) => {
      screen.updateArticle(value)
    },
  }
}

async function waitForText(selector: string, expected: string) {
  await waitForReact(() => {
    if (document.querySelector(selector)?.textContent !== expected) {
      throw new Error(`Waiting for ${expected}`)
    }
  })
}

beforeEach(() => {
  document.documentElement.classList.add('dark')
  exportFailure.active = false
  bodySpellingDelay.promise = undefined
  bodySpellingDelay.started = false
  bodyCompareDelay.promise = undefined
  bodyCompareDelay.resolve = undefined
  bodyCompareDelay.started = false
  vi.useFakeTimers({
    now: new Date(2026, 0, 15, 9, 5),
    toFake: ['Date', 'setInterval', 'clearInterval'],
  })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  requests = []
  fileResponses = []
  previewResponses = []
  postResponses = []
  ogpResponses = []
  settingsUpdates = []
  titleUpdates = []
  sharedArticleRecords = []
  pendingFileResponse = undefined
  pendingPublicationResponse = undefined
  pendingPostResponse = undefined
  resolvePostResponse = undefined
  pendingPreviewResponse = undefined
  pendingOgpResponse = undefined
  settingsUpdateError = undefined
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
        if (url === '/api/ogp') {
          if (pendingOgpResponse !== undefined) {
            const pending = pendingOgpResponse
            pendingOgpResponse = undefined
            return pending
          }
          return makeFetchResponse(ogpResponses.shift() ?? ogpResponse(null))
        }
        if (
          url.endsWith('/publication') &&
          pendingPublicationResponse !== undefined
        ) {
          const pending = pendingPublicationResponse
          pendingPublicationResponse = undefined
          return pending
        }
        if (pendingPostResponse !== undefined) {
          const pending = pendingPostResponse
          pendingPostResponse = undefined
          return pending
        }
        return makeFetchResponse(
          postResponses.shift() ??
            response({ url: 'https://github.com/example/blog/pull/14' }),
        )
      }
      if (url.includes('/preview?')) {
        if (pendingPreviewResponse !== undefined) {
          const pending = pendingPreviewResponse
          pendingPreviewResponse = undefined
          return pending
        }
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
  document.documentElement.classList.remove('dark')
  for (const observer of ogpImageObservers) observer.disconnect()
  ogpImageObservers.length = 0
  act(() => root?.unmount())
  root = undefined
  doc?.destroy()
  doc = undefined
  setArticleState = undefined
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('ArticlePublishContainer', () => {
  it('shows resolved article info and keeps YAML invalidity from publishing', async () => {
    const onBack = vi.fn<() => void>()
    const frontmatter =
      'title: {{ title }}\ndate: {{ date }}\nsample-summary: {{ title }}\nsample-tags:\n  - sample-one\n'
    const infoArticle: Article = { ...article, exportFrontmatter: frontmatter }
    const infoDestination: ExportDestination = {
      ...destination,
      frontmatter_fields: [
        { key: 'sample-summary', label: 'Summary', type: 'text' },
        { key: 'sample-tags', label: 'Topics', type: 'list' },
      ],
    }
    fileResponses.push(
      response(
        fileResponse({ content: contentFor('# Sample body', frontmatter) }),
      ),
    )
    renderPublish(
      {},
      {
        article: infoArticle,
        destinations: [infoDestination],
        onBack,
      },
    )
    await waitForButton('YAML を開く')

    const initialCard = document.querySelector(
      'section[aria-label="記事の情報"]',
    )?.textContent
    expectState(
      {
        card: initialCard,
        textarea: document.querySelector('textarea'),
        openButton: buttonState('YAML を開く'),
      },
      {
        card: 'Sample articlesample-one',
        textarea: null,
        openButton: { label: 'YAML を開く', disabled: false },
      },
    )

    await clickButton('YAML を開く')
    const input = document.querySelector<HTMLTextAreaElement>('textarea')
    if (input === null) throw new Error('The frontmatter input is missing')
    const invalidFrontmatter = frontmatter.replace(
      'sample-summary: {{ title }}',
      'sample-summary: [sample-one]',
    )
    await fillTextbox('frontmatter', invalidFrontmatter)
    const caretAfterInput = input.selectionStart
    await waitForText(
      '[role="alert"]',
      '! 「Summary」に文字以外の値が入っています。直すと、カードの表示に戻ります。',
    )

    expectState(
      {
        focused: document.activeElement === input,
        mounted: document.querySelector('textarea') === input,
        caret: input.selectionStart,
        invalid: input.getAttribute('aria-invalid'),
        describedByError:
          input
            .getAttribute('aria-describedby')
            ?.split(' ')
            .some(
              (id) =>
                document.getElementById(id)?.getAttribute('role') === 'alert',
            ) ?? false,
        card: document.querySelector('section[aria-label="記事の情報"]'),
        yamlClose: buttonState('YAML を閉じる'),
        publish: buttonState('PR #14 を更新'),
        difference: readDiffRows(),
        posts: requests.filter(({ method }) => method === 'POST').length,
      },
      {
        focused: true,
        mounted: true,
        caret: caretAfterInput,
        invalid: 'true',
        describedByError: true,
        card: null,
        yamlClose: null,
        publish: { label: 'PR #14 を更新', disabled: true },
        difference: [],
        posts: 0,
      },
    )

    await fillTextbox('frontmatter', frontmatter)
    expectState(
      {
        focused: document.activeElement === input,
        mounted: document.querySelector('textarea') === input,
        card: document.querySelector('section[aria-label="記事の情報"]')
          ?.textContent,
        yamlClose: buttonState('YAML を閉じる'),
      },
      {
        focused: true,
        mounted: true,
        card: 'Sample articlesample-one',
        yamlClose: { label: 'YAML を閉じる', disabled: false },
      },
    )
    await clickButton('本文の画面で直す')
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('closes YAML while creating a pull request', async () => {
    const frontmatter =
      'title: {{ title }}\ndate: {{ date }}\nsample-summary: Sample summary'
    const infoArticle: Article = { ...article, exportFrontmatter: frontmatter }
    const infoDestination: ExportDestination = {
      ...destination,
      frontmatter_fields: [
        { key: 'sample-summary', label: 'Summary', type: 'text' },
      ],
    }
    fileResponses.push(response(fileResponse()))
    let resolvePostResponse: ((response: Response) => void) | undefined
    pendingPostResponse = new Promise<Response>((resolve) => {
      resolvePostResponse = resolve
    })
    renderPublish({}, { article: infoArticle, destinations: [infoDestination] })
    await waitForButton('YAML を開く')
    await clickButton('YAML を開く')
    await clickButton('PR #14 を更新')
    await waitForButton('更新しています…')

    expectState(
      {
        textarea: document.querySelector('textarea'),
        back: buttonState('本文の画面で直す'),
        yaml: buttonState('YAML を閉じる'),
        yamlOpen: buttonState('YAML を開く'),
        publish: buttonState('更新しています…'),
      },
      {
        textarea: null,
        back: { label: '本文の画面で直す', disabled: true },
        yaml: null,
        yamlOpen: { label: 'YAML を開く', disabled: true },
        publish: { label: '更新しています…', disabled: true },
      },
    )

    act(() => {
      resolvePostResponse?.(
        Response.json({ url: 'https://github.com/example/blog/pull/14' }),
      )
    })
    await waitForButton('PR #14 を更新')
  })

  it('does not restrict malformed YAML when the destination has no configured fields', async () => {
    const noFieldDestination = { ...destination, frontmatter_fields: [] }
    const malformedArticle = {
      ...article,
      exportFrontmatter:
        'title: {{ title }}\ndate: {{ date }}\nsample-summary: [unfinished',
    }
    fileResponses.push(
      response(
        fileResponse({
          content: contentFor(
            '# Sample body',
            malformedArticle.exportFrontmatter,
          ),
        }),
      ),
    )
    renderPublish(
      {},
      {
        article: malformedArticle,
        destinations: [noFieldDestination],
      },
    )
    await waitForButton('PR #14 を更新')

    expectState(
      {
        textarea: document.querySelector('textarea')?.value,
        fieldError:
          document.querySelector('section[aria-label="PR"] [role="alert"]')
            ?.textContent ?? null,
        publish: buttonState('PR #14 を更新'),
      },
      {
        textarea: malformedArticle.exportFrontmatter,
        fieldError: null,
        publish: { label: 'PR #14 を更新', disabled: false },
      },
    )
  })

  it('keeps the date error visible after closing YAML while retaining the card', async () => {
    const dateDestination: ExportDestination = {
      ...destination,
      path_template: 'posts/{date}-{slug}.md',
      frontmatter_fields: [
        { key: 'sample-summary', label: 'Summary', type: 'text' },
      ],
    }
    const invalidDateFrontmatter =
      'title: {{ title }}\ndate: invalid\nsample-summary: Sample summary'
    const datedArticle = {
      ...article,
      exportFrontmatter: invalidDateFrontmatter,
    }
    fileResponses.push(response(fileResponse()))
    renderPublish(
      {},
      {
        article: datedArticle,
        destinations: [dateDestination],
      },
    )
    await waitForButton('YAML を閉じる')

    expectState(
      {
        card: document.querySelector('section[aria-label="記事の情報"]')
          ?.textContent,
        dateError: document.querySelector(
          'section[aria-label="PR"] [role="alert"]',
        )?.textContent,
        invalid: document
          .querySelector('textarea')
          ?.getAttribute('aria-invalid'),
        describedByError:
          document
            .querySelector('textarea')
            ?.getAttribute('aria-describedby')
            ?.split(' ')
            .some(
              (id) =>
                document.getElementById(id)?.getAttribute('role') === 'alert',
            ) ?? false,
      },
      {
        card: 'Sample summary',
        dateError:
          '! date を 2026-11-06 の形にしてください。ファイル名の日付に使います。',
        invalid: 'true',
        describedByError: true,
      },
    )

    await clickButton('YAML を閉じる')
    expectState(
      {
        card: document.querySelector('section[aria-label="記事の情報"]')
          ?.textContent,
        textarea: document.querySelector('textarea'),
        dateError: document.querySelector(
          'section[aria-label="PR"] [role="alert"]',
        )?.textContent,
        yamlOpenButton: buttonState('YAML を開く'),
      },
      {
        card: 'Sample summary',
        textarea: null,
        dateError:
          '! date を 2026-11-06 の形にしてください。ファイル名の日付に使います。',
        yamlOpenButton: { label: 'YAML を開く', disabled: false },
      },
    )
  })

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
    const initialStatus =
      document.querySelector('[role="status"]')?.textContent ?? null
    const initialDestination =
      document.querySelector('[aria-label="公開先"]')?.textContent ?? null
    const initialDetails =
      document.querySelector('section[aria-label="PR"] > div')?.textContent ??
      null
    act(() => {
      resolveFileResponse?.(Response.json(fileResponse()))
    })
    await waitForButton('PR #14 を更新')

    expectState(
      {
        initialStatus,
        initialDestination,
        initialDetails,
        fileRequests: getFileRequestCount(),
        difference: readDiffRows(),
        publishButton: buttonState('PR #14 を更新'),
        pullsReads: readPulls.mock.calls,
      },
      {
        initialStatus: '公開先と本文を比べています…',
        initialDestination: null,
        initialDetails: null,
        fileRequests: 1,
        difference: ['-Old body', '+# Sample body'],
        publishButton: { label: 'PR #14 を更新', disabled: false },
        pullsReads: [],
      },
    )
  })

  it('blocks PR updates while the GitHub changes are being compared', async () => {
    const baselineContent = contentFor('A shared fictional paragraph.')
    const githubContent = contentFor('A GitHub fictional paragraph.')
    fileResponses.push(response(fileResponse({ content: githubContent })))
    bodyCompareDelay.promise = new Promise<void>((resolve) => {
      bodyCompareDelay.resolve = resolve
    })
    renderPublish(
      {},
      {
        body: 'A shared fictional paragraph.',
        baselineContent,
      },
    )
    await waitForReact(() => {
      if (!bodyCompareDelay.started) {
        throw new Error('Waiting for the GitHub change comparison')
      }
    })
    await waitForText('[role="status"]', '公開先と本文を比べています…')

    expectState(
      {
        importButton: buttonState('本文に取り込む'),
        updateButton: buttonState('取り込まずに PR を更新'),
        requests: getPublishRequestCount(),
      },
      {
        importButton: null,
        updateButton: null,
        requests: 0,
      },
    )

    bodyCompareDelay.resolve?.()
    await waitForButton('取り込まずに PR を更新')
    await waitForReact(() => {
      if (buttonState('本文に取り込む')?.disabled !== false) {
        throw new Error('Waiting for the completed GitHub change comparison')
      }
    })
  })

  it('treats a missing baseline as a GitHub change', async () => {
    fileResponses.push(response(fileResponse()))
    renderPublish({}, { baselineContent: null })
    await waitForButton('本文に取り込む')

    expectState(
      {
        notice: readImportNoticeState(),
        publishButton: buttonState('取り込まずに PR を更新'),
      },
      {
        notice: {
          labels: [],
          choices: [],
          importButton: { label: '本文に取り込む', disabled: false },
        },
        publishButton: { label: '取り込まずに PR を更新', disabled: false },
      },
    )
  })

  it('opens destination details from the GitHub change notice', async () => {
    const baselineContent = contentFor('An earlier fictional paragraph.')
    fileResponses.push(
      response(
        fileResponse({ content: contentFor('A GitHub fictional paragraph.') }),
      ),
    )
    renderPublish(
      {},
      { baselineContent, body: 'An earlier fictional paragraph.' },
    )
    await waitForButton('本文に取り込む')

    expectState(
      {
        notice: readImportNoticeState() !== null,
        detailsVisible:
          document.querySelector('section[aria-label="PR"] dl') !== null,
        contentToggle: buttonState('内容を見る'),
      },
      {
        notice: true,
        detailsVisible: false,
        contentToggle: { label: '内容を見る', disabled: false },
      },
    )

    await clickButton('内容を見る')
    await waitForReact(() => {
      if (document.querySelector('section[aria-label="PR"] dl') === null) {
        throw new Error('Waiting for publish details')
      }
    })

    expectState(
      {
        notice: readImportNoticeState() !== null,
        detailsVisible:
          document.querySelector('section[aria-label="PR"] dl') !== null,
        contentToggle: buttonState('内容を閉じる'),
      },
      {
        notice: true,
        detailsVisible: true,
        contentToggle: { label: '内容を閉じる', disabled: false },
      },
    )
  })

  it('offers to expand a long wrapped choice without source line breaks', async () => {
    const baselineContent = contentFor('A shared fictional paragraph.')
    const longGithubParagraph = '公開先で更新した架空の説明です。'.repeat(32)
    fileResponses.push(
      response(fileResponse({ content: contentFor(longGithubParagraph) })),
    )
    renderPublish(
      {},
      {
        baselineContent,
        body: '本文側で更新した別の架空の段落です。',
      },
    )
    await waitForButton('本文に取り込む')
    await waitForReact(() => {
      if (readImportExpansionState().buttonLabel === null) {
        throw new Error('Waiting for the long choice expansion button')
      }
    })

    expectState(readImportExpansionState(), {
      buttonLabel: '残りの N 行を見る',
      expanded: 'false',
      clamped: true,
      expansionInsideCard: true,
    })

    const githubChoice = document.querySelector<HTMLButtonElement>(
      '[aria-label="GitHub の内容を残す"]',
    )
    const expansionButton =
      githubChoice?.parentElement?.querySelector<HTMLButtonElement>(
        'button[aria-expanded]',
      )
    if (expansionButton === null || expansionButton === undefined) {
      throw new Error('Missing the long choice expansion button')
    }
    act(() => {
      expansionButton.click()
    })

    expectState(readImportExpansionState(), {
      buttonLabel: '折りたたむ',
      expanded: 'true',
      clamped: false,
      expansionInsideCard: true,
    })
  })

  it('shows only added frontmatter lines in the GitHub diff', async () => {
    const baselineContent = contentFor('A shared fictional paragraph.')
    const githubContent = contentFor(
      'A shared fictional paragraph.',
      `${articleFrontmatter}\nsummary: A newly added fictional summary`,
    )
    fileResponses.push(response(fileResponse({ content: githubContent })))
    renderPublish(
      {},
      { baselineContent, body: 'A shared fictional paragraph.' },
    )
    await waitForButton('本文に取り込む')

    expectState(
      {
        github: readImportDiffState('GitHub での変更'),
        body: readImportDiffState('本文での変更'),
      },
      {
        github: {
          summary: '+1 −0',
          rows: [{ marker: '+', text: 'A newly added fictional summary' }],
        },
        body: null,
      },
    )
  })

  it('shows list item comments in the GitHub frontmatter diff', async () => {
    const body = 'A shared fictional paragraph.'
    const baselineFrontmatter = [
      'title: "Sample article"',
      'date: "2032-04-09"',
      'tags:',
      '  - shared-tag',
    ].join('\n')
    const githubFrontmatter = [
      'title: "Sample article"',
      'date: "2032-04-09"',
      'tags:',
      '  - shared-tag # Keep this tag note',
    ].join('\n')
    const tagDestination: ExportDestination = {
      ...destination,
      frontmatter_fields: [{ key: 'tags', label: 'Tags', type: 'list' }],
    }
    fileResponses.push(
      response(fileResponse({ content: contentFor(body, githubFrontmatter) })),
    )
    renderPublish(
      {},
      {
        article: { ...article, exportFrontmatter: baselineFrontmatter },
        baselineContent: contentFor(body, baselineFrontmatter),
        body,
        destinations: [tagDestination],
      },
    )
    await waitForButton('本文に取り込む')

    expectState(readImportDiffState('GitHub での変更'), {
      summary: '+1 −0',
      rows: [{ marker: '+', text: '# Keep this tag note' }],
    })
  })

  it('keeps a list item comment visible when the GitHub list also grows', async () => {
    const body = 'A shared fictional paragraph.'
    const baselineFrontmatter = [
      'title: "Sample article"',
      'date: "2032-04-09"',
      'tags:',
      '  - shared-tag',
    ].join('\n')
    const githubFrontmatter = [
      'title: "Sample article"',
      'date: "2032-04-09"',
      'tags:',
      '  - shared-tag # Keep this tag note',
      '  - github-only-tag',
    ].join('\n')
    const tagDestination: ExportDestination = {
      ...destination,
      frontmatter_fields: [{ key: 'tags', label: 'Tags', type: 'list' }],
    }
    fileResponses.push(
      response(fileResponse({ content: contentFor(body, githubFrontmatter) })),
    )
    renderPublish(
      {},
      {
        article: { ...article, exportFrontmatter: baselineFrontmatter },
        baselineContent: contentFor(body, baselineFrontmatter),
        body,
        destinations: [tagDestination],
      },
    )
    await waitForButton('本文に取り込む')

    expectState(readImportDiffState('GitHub での変更'), {
      summary: '+3 −1',
      rows: [
        { marker: '-', text: '  "shared-tag"' },
        { marker: '+', text: '  "shared-tag",' },
        { marker: '+', text: '  "github-only-tag"' },
        { marker: '+', text: '# Keep this tag note' },
      ],
    })
  })

  it('shows list item comments in the conflict choices', async () => {
    const body = 'A shared fictional paragraph.'
    const baselineFrontmatter = [
      'title: "Sample article"',
      'date: "2032-04-09"',
      'tags:',
      '  - shared-tag',
    ].join('\n')
    const githubFrontmatter = [
      'title: "Sample article"',
      'date: "2032-04-09"',
      'tags:',
      '  - shared-tag # Keep this tag note',
    ].join('\n')
    const articleFrontmatter = [
      'title: "Sample article"',
      'date: "2032-04-09"',
      'tags:',
      '  - shared-tag',
      '  - article-only-tag',
    ].join('\n')
    const tagDestination: ExportDestination = {
      ...destination,
      frontmatter_fields: [{ key: 'tags', label: 'Tags', type: 'list' }],
    }
    fileResponses.push(
      response(fileResponse({ content: contentFor(body, githubFrontmatter) })),
    )
    renderPublish(
      {},
      {
        article: { ...article, exportFrontmatter: articleFrontmatter },
        baselineContent: contentFor(body, baselineFrontmatter),
        body,
        destinations: [tagDestination],
      },
    )
    await waitForButton('取り込まずに PR を更新')

    expectState(
      [
        ...document.querySelectorAll<HTMLElement>(
          'section[aria-label="公開先からの変更"] [role="radio"]',
        ),
      ].map((radio) => ({
        label: radio.getAttribute('aria-label'),
        text: radio.querySelector('.whitespace-pre-wrap')?.textContent ?? null,
        tags: [...radio.querySelectorAll('.bg-article-info-tag')].map(
          ({ textContent }) => textContent,
        ),
      })),
      [
        {
          label: 'GitHub の内容を残す',
          text: ['[', '  "shared-tag"', ']', '# Keep this tag note'].join('\n'),
          tags: [],
        },
        {
          label: '本文の内容を残す',
          text: null,
          tags: ['shared-tag', 'article-only-tag'],
        },
      ],
    )
  })

  it('keeps conflicts out of both diff boxes and combines the import guidance', async () => {
    const baselineContent = contentFor('A shared fictional paragraph.')
    const githubContent = contentFor('A GitHub-only fictional edit.')
    fileResponses.push(response(fileResponse({ content: githubContent })))
    renderPublish(
      {},
      {
        baselineContent,
        body: 'An article-only fictional edit.',
      },
    )
    await waitForButton('取り込まずに PR を更新')
    const notice = document.querySelector(
      'section[aria-label="公開先からの変更"]',
    )
    const paragraphs = [...(notice?.querySelectorAll('p') ?? [])].map(
      ({ textContent }) => textContent,
    )

    expectState(
      {
        githubDiff: readImportDiffState('GitHub での変更'),
        bodyDiff: readImportDiffState('本文での変更'),
        headings: [...(notice?.querySelectorAll('h4') ?? [])].map(
          ({ textContent }) => textContent,
        ),
        choices: [...(notice?.querySelectorAll('[role="radio"]') ?? [])].length,
        skipBorderColor: buttonBorderColor('取り込まずに PR を更新'),
        guidance: paragraphs.at(-1),
      },
      {
        githubDiff: null,
        bodyDiff: null,
        headings: [],
        choices: 2,
        skipBorderColor: 'rgb(161, 161, 170)',
        guidance:
          'あと 1 件選ぶと、取り込めます。取り込むと、ほかの変更はどちらも残ります。取り込まずに更新すると、GitHub での変更は PR から消えます。',
      },
    )
  })

  it('omits the empty added line when GitHub removed a body paragraph', async () => {
    const baselineContent = contentFor('A shared fictional paragraph.')
    const githubContent = contentFor('')
    fileResponses.push(response(fileResponse({ content: githubContent })))
    renderPublish(
      {},
      {
        baselineContent,
        body: 'A shared fictional paragraph.',
      },
    )
    await waitForButton('本文に取り込む')

    expectState(
      {
        github: readImportDiffState('GitHub での変更'),
        body: readImportDiffState('本文での変更'),
      },
      {
        github: {
          summary: '+0 −1',
          rows: [{ marker: '-', text: 'A shared fictional paragraph.' }],
        },
        body: null,
      },
    )
  })

  it('shows only the added article paragraph in the body diff', async () => {
    const baselineBody = 'A shared fictional paragraph.'
    const articleBody = `${baselineBody}\n\nAn article-only fictional addition.`
    const baselineFrontmatter = articleFrontmatter
    const githubFrontmatter = `${baselineFrontmatter}\nsummary: A GitHub-only fictional summary`
    const summaryDestination: ExportDestination = {
      ...destination,
      frontmatter_fields: [{ key: 'summary', label: 'Summary', type: 'text' }],
    }
    fileResponses.push(
      response(
        fileResponse({
          content: contentFor(baselineBody, githubFrontmatter),
        }),
      ),
    )
    renderPublish(
      {},
      {
        baselineContent: contentFor(baselineBody, baselineFrontmatter),
        body: articleBody,
        destinations: [summaryDestination],
      },
    )
    await waitForButton('本文に取り込む')

    expectState(
      {
        github: readImportDiffState('GitHub での変更'),
        body: readImportDiffState('本文での変更'),
      },
      {
        github: {
          summary: '+1 −0',
          rows: [{ marker: '+', text: 'A GitHub-only fictional summary' }],
        },
        body: {
          summary: '+1 −0',
          rows: [{ marker: '+', text: 'An article-only fictional addition.' }],
        },
      },
    )
  })

  it.each([
    {
      case: 'an open pull request',
      pullRequest: openPull,
      initialLabel: '取り込まずに PR を更新',
      busyLabel: '更新しています…',
    },
    {
      case: 'a merged pull request',
      pullRequest: mergedPull,
      initialLabel: '取り込まずに PR を作成',
      busyLabel: '作成しています…',
    },
  ])(
    'shows a disabled progress label while skipping import to $case',
    async ({ pullRequest, initialLabel, busyLabel }) => {
      const baselineContent = contentFor('A shared fictional paragraph.')
      const githubContent = contentFor('A GitHub fictional paragraph.')
      fileResponses.push(
        response(
          fileResponse({ content: githubContent, pull_request: pullRequest }),
        ),
      )
      pendingPostResponse = new Promise<Response>((resolve) => {
        resolvePostResponse = resolve
      })
      renderPublish(
        {},
        {
          baselineContent,
          body: 'A shared fictional paragraph.',
        },
      )
      await waitForButton(initialLabel)
      await clickButton(initialLabel)
      await waitForReact(() => {
        if (requests.filter(({ method }) => method === 'POST').length !== 1) {
          throw new Error('Waiting for the pull request update')
        }
      })

      expectState(buttonState(busyLabel), {
        label: busyLabel,
        disabled: true,
      })
    },
  )

  it('renders code block conflict choices in a monospace face', async () => {
    const baselineContent = contentFor('```ts\nconst version = 1\n```')
    const githubContent = contentFor('```ts\nconst version = 2\n```')
    fileResponses.push(response(fileResponse({ content: githubContent })))
    renderPublish(
      {},
      {
        baselineContent,
        body: '```ts\nconst version = 3\n```',
      },
    )
    await waitForButton('取り込まずに PR を更新')

    const monospaceFontFamily = getComputedStyle(document.documentElement)
      .getPropertyValue('--font-mono')
      .replaceAll(/["']/gu, '')
      .trim()

    expectState(
      [...document.querySelectorAll<HTMLElement>('[role="radio"]')].map(
        (choice) => {
          const expectedCode =
            choice.getAttribute('aria-label') === 'GitHub の内容を残す'
              ? '```ts\nconst version = 2\n```'
              : '```ts\nconst version = 3\n```'
          const value = [...choice.querySelectorAll<HTMLElement>('span')].find(
            ({ textContent }) => textContent === expectedCode,
          )
          return value === undefined
            ? null
            : getComputedStyle(value).fontFamily.replaceAll(/["']/gu, '')
        },
      ),
      [monospaceFontFamily, monospaceFontFamily],
    )
  })

  it('hides preview copy while import choices are unresolved', async () => {
    const baselineContent = contentFor('A shared fictional paragraph.')
    const githubContent = contentFor('A GitHub fictional paragraph.')
    const previewUrl = 'https://preview.example.test/sample-entry'
    previewResponses.push(
      response({ preview: { status: 'ready', url: previewUrl } }),
    )
    fileResponses.push(response(fileResponse({ content: githubContent })))
    renderPublish(
      {},
      {
        baselineContent,
        body: 'An article-only fictional paragraph.',
        destinations: [
          {
            ...destination,
            article_url_template: 'https://blog.example.test/posts/{slug}',
          },
        ],
      },
    )
    await waitForButton('本文に取り込む')
    await waitForReact(() => {
      if (document.querySelector(`a[href="${previewUrl}"]`) === null) {
        throw new Error('Waiting for the ready preview link')
      }
    })
    await waitForReact(() => {
      if (
        ![...document.querySelectorAll('p')].some(
          ({ textContent }) =>
            textContent === 'この記事には OG 画像がありません。',
        )
      ) {
        throw new Error('Waiting for the missing OG image notice')
      }
    })

    expectState(
      [...document.querySelectorAll('section[aria-label="PR"] p')].map(
        ({ textContent }) => textContent,
      ),
      [
        '! PR #14 と本文の両方に変更があります。 内容を見る',
        '同じ所の変更が 1 件あります。残す方を選んでください。',
        'あと 1 件選ぶと、取り込めます。取り込むと、ほかの変更はどちらも残ります。取り込まずに更新すると、GitHub での変更は PR から消えます。',
        'この記事には OG 画像がありません。',
      ],
    )
  })

  it('shows the preview copy, link and OG image for a ready preview', () => {
    const previewUrl = 'https://preview.example.test/sample-entry'
    const ogpImageUrl = 'https://preview.example.test/sample-image.png'
    const props: ArticlePublishViewProps = {
      destinations: [
        {
          ...destination,
          article_url_template: 'https://blog.example.test/posts/{slug}',
        },
      ],
      selectedDestinationId: destination.id,
      slug: 'sample-entry',
      frontmatter: articleFrontmatter,
      frontmatterValues: {},
      targetFrontmatter: articleFrontmatter,
      changeLines: [],
      hasChanges: true,
      remoteStatus: 'ready',
      canPublish: true,
      response: fileResponse({ pull_request: null }),
      preview: { status: 'ready', url: previewUrl },
      previewOgpState: { status: 'ready', imageUrl: ogpImageUrl },
      onPreviewOgpRetry: () => {},
      onPreviewOgpImageLoad: () => {},
      onPreviewOgpImageError: () => {},
      onDestinationChange: () => {},
      onSlugChange: () => true,
      onFrontmatterChange: () => {},
      onRetry: () => {},
      onContentOpenChange: () => {},
      onPublish: () => {},
      onStartPublication: () => {},
      onBackToArticle: () => {},
    }
    const host = document.createElement('div')
    document.body.append(host)
    root = createRoot(host)
    act(() => root?.render(<ArticlePublishView {...props} />))

    expectState(
      {
        prParagraphs: [
          ...document.querySelectorAll('section[aria-label="PR"] p'),
        ].map(({ textContent }) => textContent),
        previewLink:
          document.querySelector(`a[href="${previewUrl}"]`)?.textContent ??
          null,
        ogpImage:
          document
            .querySelector<HTMLImageElement>('img[alt="記事の OG 画像"]')
            ?.getAttribute('src') ?? null,
        ogpImageLink:
          document
            .querySelector('a[aria-label="OG 画像を原寸で開く"]')
            ?.getAttribute('href') ?? null,
      },
      {
        prParagraphs: [
          '記事の PR を GitHub に作り、更新します。読者にはまだ見えません。',
          'preview と OG 画像は、いま PR に入っている内容です。',
        ],
        previewLink: 'preview を開く ↗',
        ogpImage: ogpImageUrl,
        ogpImageLink: ogpImageUrl,
      },
    )
  })

  it('clears a preview when the open pull request is merged', async () => {
    const previewDestination: ExportDestination = {
      ...destination,
      article_url_template: 'https://blog.example.test/posts/{slug}',
    }
    const previewUrl = 'https://preview.example.test/sample-entry'
    const ogpImageUrl = 'https://blog.example.test/images/sample.png'
    fileResponses.push(
      response(fileResponse()),
      response(
        fileResponse({
          content: contentFor('A revised remote fictional paragraph.'),
          pull_request: mergedPull,
        }),
      ),
    )
    previewResponses.push(
      response({ preview: { status: 'ready', url: previewUrl } }),
    )
    ogpResponses.push(ogpResponse(ogpImageUrl))
    const imageLoad = dispatchOgpImageEventOnInsert('load')
    renderPublish({}, { destinations: [previewDestination] })
    await waitForButton('PR #14 を更新')
    await waitForReact(() => {
      if (
        document.querySelector(`a[href="${previewUrl}"]`) === null ||
        imageLoad.imageUrls.length !== 1 ||
        document.querySelector('img[alt="記事の OG 画像"]') === null
      ) {
        throw new Error('Waiting for the ready pull request preview')
      }
    })
    await clickButton('PR #14 を更新')
    await waitForReact(() => {
      if (
        getFileRequestCount() !== 2 ||
        document.querySelector(`a[href="${previewUrl}"]`) !== null ||
        document.querySelector('img[alt="記事の OG 画像"]') !== null
      ) {
        throw new Error('Waiting for the merged pull request refresh')
      }
    })

    expectState(
      {
        previewCopy: [
          ...document.querySelectorAll('section[aria-label="PR"] p'),
        ]
          .map(({ textContent }) => textContent)
          .filter(
            (text) =>
              text === 'preview と OG 画像は、いま PR に入っている内容です。',
          ),
        previewLink:
          document.querySelector(`a[href="${previewUrl}"]`)?.textContent ??
          null,
        ogpImage:
          document
            .querySelector<HTMLImageElement>('img[alt="記事の OG 画像"]')
            ?.getAttribute('src') ?? null,
      },
      {
        previewCopy: [],
        previewLink: null,
        ogpImage: null,
      },
    )
  })

  it('gives list values the dark tag background in both conflict choices', async () => {
    const sharedFrontmatter =
      'title: "Sample article"\ndate: "2032-04-09"\ntags: [shared-tag]'
    const articleFrontmatter =
      'title: "Sample article"\ndate: "2032-04-09"\ntags: [article-tag]'
    const githubFrontmatter =
      'title: "Sample article"\ndate: "2032-04-09"\ntags: [github-tag]'
    const tagDestination: ExportDestination = {
      ...destination,
      frontmatter_fields: [{ key: 'tags', label: 'Tags', type: 'list' }],
    }
    fileResponses.push(
      response(
        fileResponse({
          content: contentFor(
            'A shared fictional paragraph.',
            githubFrontmatter,
          ),
        }),
      ),
    )
    renderPublish(
      {},
      {
        article: { ...article, exportFrontmatter: articleFrontmatter },
        baselineContent: contentFor(
          'A shared fictional paragraph.',
          sharedFrontmatter,
        ),
        body: 'A shared fictional paragraph.',
        destinations: [tagDestination],
      },
    )
    await waitForButton('取り込まずに PR を更新')

    expectState(
      [...document.querySelectorAll('[role="radio"] .bg-article-info-tag')].map(
        (tag) => getComputedStyle(tag).backgroundColor,
      ),
      ['rgb(38, 38, 38)', 'rgb(38, 38, 38)'],
    )
    await clickRadio('GitHub の内容を残す')

    expectState(
      [...document.querySelectorAll('[role="radio"] .bg-article-info-tag')].map(
        (tag) => ({
          background: getComputedStyle(tag).backgroundColor,
          color: getComputedStyle(tag).color,
        }),
      ),
      [
        { background: 'rgb(38, 38, 38)', color: 'rgb(250, 250, 250)' },
        { background: 'rgb(38, 38, 38)', color: 'rgb(161, 161, 170)' },
      ],
    )
  })

  it('renders deleted conflict values in muted text', async () => {
    const baselineContent = contentFor(
      'A shared fictional paragraph.\n\nA stable fictional paragraph.',
    )
    const githubContent = contentFor('A stable fictional paragraph.')
    fileResponses.push(response(fileResponse({ content: githubContent })))
    renderPublish(
      {},
      {
        baselineContent,
        body: 'A locally edited fictional paragraph.\n\nA stable fictional paragraph.',
      },
    )
    await waitForButton('取り込まずに PR を更新')

    expectState(
      [...document.querySelectorAll<HTMLElement>('[role="radio"] span')]
        .filter(({ textContent }) => textContent === '消しました')
        .map((value) => ({
          text: value.textContent,
          color: getComputedStyle(value).color,
        })),
      [{ text: '消しました', color: 'rgb(161, 161, 170)' }],
    )
  })

  it('imports a selected GitHub change and restores the same notice with undo', async () => {
    const baselineContent = contentFor('A shared fictional paragraph.')
    const githubContent = contentFor('A GitHub fictional paragraph.')
    fileResponses.push(
      response(fileResponse({ content: githubContent })),
      response(fileResponse({ content: githubContent })),
    )
    renderPublish(
      {},
      {
        body: 'A body fictional paragraph.',
        baselineContent,
      },
    )
    await waitForButton('取り込まずに PR を更新')
    await waitForButton('本文に取り込む')

    expectState(
      {
        importButton: buttonState('本文に取り込む'),
        githubOption: buttonState('GitHub の内容を残す'),
        bodyOption: buttonState('本文の内容を残す'),
        choiceStates: [
          ...document.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
        ].map((button) => ({
          label: button.getAttribute('aria-label'),
          checked: button.getAttribute('aria-checked'),
        })),
      },
      {
        importButton: { label: '本文に取り込む', disabled: true },
        githubOption: { label: 'GitHub の内容を残す', disabled: false },
        bodyOption: { label: '本文の内容を残す', disabled: false },
        choiceStates: [
          { label: 'GitHub の内容を残す', checked: 'false' },
          { label: '本文の内容を残す', checked: 'false' },
        ],
      },
    )
    await clickRadio('GitHub の内容を残す')
    expectState(
      [...document.querySelectorAll<HTMLButtonElement>('[role="radio"]')].map(
        (button) => ({
          label: button.getAttribute('aria-label'),
          checked: button.getAttribute('aria-checked'),
        }),
      ),
      [
        { label: 'GitHub の内容を残す', checked: 'true' },
        { label: '本文の内容を残す', checked: 'false' },
      ],
    )
    await clickButton('本文に取り込む')
    await waitForButton('元に戻す')
    await waitForText(
      'section[aria-label="PR"] p',
      'PR #14 は本文と同じ内容です (08:16 に更新)。 内容を見る',
    )

    expectState(
      {
        body: doc?.getText('body').toJSON(),
        recordedContent: doc
          ?.getMap<string>('lastSharedArticles')
          .get(JSON.stringify(['sample-site', openPull.url])),
        notice: document.querySelector('section[aria-label="取り込み結果"] p')
          ?.textContent,
        undoBorderColor: buttonBorderColor('元に戻す'),
        prParagraphs: [
          ...document.querySelectorAll('section[aria-label="PR"] p'),
        ].map(({ textContent }) => textContent),
        detailsVisible:
          document.querySelector('section[aria-label="PR"] dl') !== null,
      },
      {
        body: 'A GitHub fictional paragraph.',
        recordedContent: githubContent,
        notice: 'GitHub での変更を本文に取り込みました。',
        undoBorderColor: 'rgb(161, 161, 170)',
        prParagraphs: [
          'PR #14 は本文と同じ内容です (08:16 に更新)。 内容を見る',
          'GitHub での変更を本文に取り込みました。',
        ],
        detailsVisible: false,
      },
    )

    await clickButton('元に戻す')
    await waitForButton('本文に取り込む')
    expectState(
      {
        body: doc?.getText('body').toJSON(),
        recordedContent: doc
          ?.getMap<string>('lastSharedArticles')
          .get(JSON.stringify(['sample-site', openPull.url])),
        importButton: buttonState('本文に取り込む'),
      },
      {
        body: 'A body fictional paragraph.',
        recordedContent: baselineContent,
        importButton: { label: '本文に取り込む', disabled: true },
      },
    )
  })

  it('hides undo after the article body changes following an import', async () => {
    const baselineContent = contentFor('A shared fictional paragraph.')
    const githubContent = contentFor('A GitHub fictional paragraph.')
    fileResponses.push(
      response(fileResponse({ content: githubContent })),
      response(fileResponse({ content: githubContent })),
    )
    const rendered = renderPublish(
      {},
      {
        body: 'A body fictional paragraph.',
        baselineContent,
      },
    )
    await waitForButton('本文に取り込む')
    await clickRadio('GitHub の内容を残す')
    await clickButton('本文に取り込む')
    await waitForButton('元に戻す')
    await waitForReact(() => {
      if (getFileRequestCount() !== 2) {
        throw new Error('Waiting for the imported content refresh')
      }
    })

    rendered.updateBody('A later article edit.')
    await waitForReact(() => {
      if (buttonState('元に戻す') !== null) {
        throw new Error('Waiting for undo to be cleared')
      }
    })

    expectState(
      {
        body: doc?.getText('body').toJSON(),
        undo: buttonState('元に戻す'),
      },
      {
        body: 'A later article edit.',
        undo: null,
      },
    )
  })

  it('clears undo when title or frontmatter changes after an unchanged metadata import', async () => {
    const baselineContent = contentFor('A shared fictional paragraph.')
    const githubContent = contentFor('A GitHub fictional paragraph.')
    fileResponses.push(
      response(fileResponse({ content: githubContent })),
      response(fileResponse({ content: githubContent })),
    )
    const rendered = renderPublish(
      {},
      {
        body: 'A shared fictional paragraph.',
        baselineContent,
      },
    )
    await waitForButton('本文に取り込む')
    await clickButton('本文に取り込む')
    await waitForButton('元に戻す')

    rendered.updateArticle({
      ...article,
      title: 'An external title edit',
      exportFrontmatter: 'title: "An external title edit"\ndate: "2032-04-09"',
    })
    await waitForReact(() => {
      if (buttonState('元に戻す') !== null) {
        throw new Error('Waiting for stale undo to be cleared')
      }
    })

    expectState(
      {
        body: doc?.getText('body').toJSON(),
        undo: buttonState('元に戻す'),
      },
      {
        body: 'A GitHub fictional paragraph.',
        undo: null,
      },
    )
  })

  it('keeps memo, evidence and pending proposal positions on unchanged body text', async () => {
    const baselineBody = [
      'An earlier opening.',
      '',
      'A retained paragraph.',
      '',
      'An earlier ending.',
    ].join('\n')
    const body = [
      'An earlier opening.',
      '',
      'A retained paragraph.',
      '',
      'An article-only ending.',
    ].join('\n')
    const githubBody = [
      'A longer GitHub opening.',
      '',
      'A retained paragraph.',
      '',
      'An earlier ending.',
    ].join('\n')
    const baselineContent = contentFor(baselineBody)
    const githubContent = contentFor(githubBody)
    fileResponses.push(
      response(fileResponse({ content: githubContent })),
      response(fileResponse({ content: githubContent })),
    )
    renderPublish({}, { body, baselineContent })
    const currentDoc = doc
    if (currentDoc === undefined) throw new Error('Expected the article doc')
    const currentBody = currentDoc.getText('body')
    const retainedStart = body.indexOf('A retained paragraph.')
    const retainedEnd = retainedStart + 'A retained paragraph.'.length
    const memoResult = addMemo(currentDoc, {
      id: 'memo-anchor',
      text: 'A research note\nKeep the supporting details.',
      order: 2,
    })
    memoResult.match(
      () => undefined,
      (error) => {
        throw error
      },
    )
    const evidence = new Y.Map<unknown>()
    evidence.set(
      'from',
      Y.relativePositionToJSON(
        Y.createRelativePositionFromTypeIndex(currentBody, retainedStart, 1),
      ),
    )
    evidence.set(
      'to',
      Y.relativePositionToJSON(
        Y.createRelativePositionFromTypeIndex(currentBody, retainedEnd, -1),
      ),
    )
    evidence.set('claim', 'A retained paragraph.')
    evidence.set('sourceId', null)
    evidence.set('quote', 'A retained paragraph.')
    evidence.set('verdict', 'supported')
    evidence.set('checkedAt', '2032-04-09T00:00:00.000Z')
    currentDoc
      .getMap<Y.Map<unknown>>('evidence')
      .set('evidence-anchor', evidence)
    const proposal = new Y.Map<unknown>()
    const proposalStart = body.indexOf('retained')
    const proposalEnd = proposalStart + 'retained'.length
    proposal.set(
      'from',
      Y.relativePositionToJSON(
        Y.createRelativePositionFromTypeIndex(currentBody, proposalStart, 1),
      ),
    )
    proposal.set(
      'to',
      Y.relativePositionToJSON(
        Y.createRelativePositionFromTypeIndex(currentBody, proposalEnd, -1),
      ),
    )
    proposal.set('original', 'retained')
    proposal.set('replacement', 'preserved')
    proposal.set('note', 'Keep the pending suggestion.')
    proposal.set('status', 'pending')
    proposal.set('createdAt', '2032-04-09T00:00:00.000Z')
    currentDoc
      .getMap<Y.Map<unknown>>('proposals')
      .set('proposal-anchor', proposal)

    await waitForButton('本文に取り込む')
    await clickButton('本文に取り込む')
    await waitForButton('元に戻す')

    const expectedBody = [
      'A longer GitHub opening.',
      '',
      'A retained paragraph.',
      '',
      'An article-only ending.',
    ].join('\n')
    const expectedRetainedStart = expectedBody.indexOf('A retained paragraph.')
    const expectedProposalStart = expectedBody.indexOf('retained')
    expectState(
      {
        body: currentBody.toJSON(),
        memos: listMemos(currentDoc).map(
          ({ contentText, id, order, state, title }) => ({
            contentText,
            id,
            order,
            state,
            title,
          }),
        ),
        evidence: listEvidence(currentDoc).map((item) => {
          const from = Y.createAbsolutePositionFromRelativePosition(
            item.from,
            currentDoc,
          )
          const to = Y.createAbsolutePositionFromRelativePosition(
            item.to,
            currentDoc,
          )
          if (from === null || to === null)
            throw new Error('Expected evidence anchors to resolve')
          return {
            claim: item.currentClaim,
            edited: item.edited,
            from: from.index,
            id: item.id,
            to: to.index,
          }
        }),
        proposals: listPendingProposalSuggestions(currentDoc),
      },
      {
        body: expectedBody,
        memos: [
          {
            contentText: 'Keep the supporting details.',
            id: 'memo-anchor',
            order: 2,
            state: { kind: 'unorganized' },
            title: 'A research note',
          },
        ],
        evidence: [
          {
            claim: 'A retained paragraph.',
            edited: false,
            from: expectedRetainedStart,
            id: 'evidence-anchor',
            to: expectedRetainedStart + 'A retained paragraph.'.length,
          },
        ],
        proposals: [
          {
            from: expectedProposalStart,
            id: 'proposal-anchor',
            note: 'Keep the pending suggestion.',
            replacement: 'preserved',
            to: expectedProposalStart + 'retained'.length,
          },
        ],
      },
    )
  })

  it.each([
    {
      case: 'an open pull request',
      remote: { pull_request: openPull },
      publishLabel: '取り込まずに PR を更新',
    },
    {
      case: 'a published article',
      remote: {
        pull_request: mergedPull,
        published: { path: 'posts/sample-entry.md', date: '2032-04-09' },
      },
      publishLabel: '取り込まずに PR を作成',
    },
  ])(
    'publishes byte-identical MDX after importing frontmatter additions and deletions for $case',
    async ({ remote, publishLabel }) => {
      const mdxDestination: ExportDestination = {
        ...destination,
        format: 'mdx',
        frontmatter_fields: [
          { key: 'summary', label: '概要', type: 'text' },
          { key: 'tags', label: 'タグ', type: 'list' },
        ],
      }
      const body = [
        'An unchanged line<br>',
        '',
        '* one',
        '* two',
        '',
        '{x}',
        '',
        'A {/* a fictional note */} paragraph.',
      ].join('\n')
      const githubFrontmatter = [
        'title: "Sample article"',
        'date: "2032-04-09"',
        'summary: "A remote summary" # Keep the remote note',
        'tags: [one, two] # Keep the flow list',
      ].join('\n')
      const articleFrontmatterWithOldField = [
        'title: "Sample article"',
        'date: "2032-04-09"',
        'summary: "An earlier summary"',
        'obsolete: "Remove this field"',
      ].join('\n')
      const articleWithOldFrontmatter = {
        ...article,
        exportFrontmatter: articleFrontmatterWithOldField,
      }
      const githubContent = contentFor(body, githubFrontmatter)
      const baselineContent = contentFor(body, articleFrontmatterWithOldField)
      fileResponses.push(
        response(fileResponse({ ...remote, content: githubContent })),
        response(fileResponse({ ...remote, content: baselineContent })),
      )
      renderPublish(
        {},
        {
          article: articleWithOldFrontmatter,
          baselineContent,
          body,
          destinations: [mdxDestination],
        },
      )
      await waitForButton('本文に取り込む', 10_000)
      await clickButton('本文に取り込む')
      await waitForButton(publishLabel)
      await clickButton(publishLabel)
      await waitForReact(() => {
        if (requests.filter(({ method }) => method === 'POST').length !== 1) {
          throw new Error('Waiting for the imported MDX update')
        }
      })

      expectState(
        {
          posts: requests.filter(({ method }) => method === 'POST'),
        },
        {
          posts: [
            {
              method: 'POST',
              url: '/api/export/sample-site/articles/sample-article',
              body: {
                slug: 'sample-entry',
                content: githubContent,
                sha: 'fictional-old-sha',
              },
            },
          ],
        },
      )
    },
  )

  it('restores the original title and unsaved frontmatter template after undo', async () => {
    const articleWithoutFrontmatter = { ...article }
    delete articleWithoutFrontmatter.exportFrontmatter
    const summaryDestination: ExportDestination = {
      ...destination,
      frontmatter_fields: [{ key: 'summary', label: '概要', type: 'text' }],
    }
    const baselineContent = contentFor(
      'A shared fictional paragraph.',
      'title: "Sample article"\ndate: "2032-04-09"\nsummary: "An earlier summary"',
    )
    const githubContent = contentFor(
      'A shared fictional paragraph.',
      'title: "Remote article"\ndate: "2032-04-09"\nsummary: "A GitHub summary"',
    )
    fileResponses.push(
      response(fileResponse({ content: githubContent })),
      response(fileResponse({ content: githubContent })),
    )
    renderPublish(
      {},
      {
        article: articleWithoutFrontmatter,
        destinations: [summaryDestination],
        body: 'A shared fictional paragraph.',
        baselineContent,
      },
    )
    await waitForButton('本文に取り込む')
    await clickRadio('GitHub の内容を残す')
    await clickButton('本文に取り込む')
    await waitForButton('元に戻す')
    await clickButton('元に戻す')
    await waitForButton('本文に取り込む')
    await clickButton('内容を見る')
    await waitForButton('YAML を開く')
    await clickButton('YAML を開く')

    expectState(
      {
        titleUpdates,
        settingsUpdates,
        frontmatter:
          document.querySelector<HTMLTextAreaElement>('textarea')?.value,
      },
      {
        titleUpdates: [
          { id: 'sample-article', title: 'Remote article' },
          { id: 'sample-article', title: 'Sample article' },
        ],
        settingsUpdates: [
          {
            id: 'sample-article',
            settings: {
              exportFrontmatter:
                "title: {{ title }}\ndate: '2032-04-09'\nsummary: 'A GitHub summary'",
            },
          },
          {
            id: 'sample-article',
            settings: { exportFrontmatter: undefined },
          },
        ],
        frontmatter: 'title: {{ title }}\ndate: {{ date }}',
      },
    )
  })

  it('imports malformed GitHub YAML as one frontmatter change', async () => {
    const baselineContent = contentFor(
      '# Sample body',
      'title: "Sample article"\ndate: "2032-04-09"',
    )
    const githubContent = contentFor(
      '# Sample body',
      'title: [invalid\ndate: "2032-04-09"',
    )
    fileResponses.push(response(fileResponse({ content: githubContent })))
    renderPublish({}, { baselineContent })
    await waitForButton('本文に取り込む')
    const importNotice = readImportNoticeState()
    await clickButton('本文に取り込む')

    expectState(
      {
        body: doc?.getText('body').toJSON(),
        alert: document.querySelector('[role="alert"]')?.textContent ?? null,
        importNotice,
        settingsUpdates,
      },
      {
        body: '# Sample body',
        alert: null,
        importNotice: {
          labels: [],
          choices: [],
          importButton: { label: '本文に取り込む', disabled: false },
        },
        settingsUpdates: [
          {
            id: 'sample-article',
            settings: {
              exportFrontmatter: "title: [invalid\ndate: '2032-04-09'",
            },
          },
        ],
      },
    )
  })

  it('shows new GitHub changes after the imported file changes', async () => {
    const baselineContent = contentFor('An earlier fictional paragraph.')
    const importedContent = contentFor('A GitHub fictional paragraph.')
    const latestBody = 'A newer GitHub fictional paragraph.'
    const latestContent = contentFor(latestBody)
    fileResponses.push(
      response(fileResponse({ content: importedContent })),
      response(fileResponse({ content: importedContent })),
    )
    const rendered = renderPublish(
      {},
      {
        body: 'A body fictional paragraph.',
        baselineContent,
      },
    )
    await waitForButton('本文に取り込む')
    await clickRadio('GitHub の内容を残す')
    await clickButton('本文に取り込む')
    await waitForButton('元に戻す')
    await waitForReact(() => {
      if (getFileRequestCount() !== 2) {
        throw new Error('Waiting for the imported content refresh')
      }
    })
    fileResponses.push(response(fileResponse({ content: latestContent })))
    rendered.updateArticle({ ...article, exportSlug: 'another-entry' })
    await waitForReact(() => {
      const currentChange = document.querySelector(
        '[aria-label="公開先からの変更"] [aria-label="GitHub での変更"]',
      )
      if (
        getFileRequestCount() !== 3 ||
        currentChange === null ||
        !currentChange.textContent.includes(latestBody)
      ) {
        throw new Error('Waiting for the changed destination file')
      }
    })
    await waitForButton('本文に取り込む')

    expectState(
      {
        importedNotice: document.querySelector(
          'section[aria-label="取り込み結果"]',
        ),
        labels: readImportNoticeState()?.labels,
        changes: [
          ...document.querySelectorAll(
            '[aria-label="公開先からの変更"] [aria-label="GitHub での変更"]',
          ),
        ].map((change) => ({
          label: change.querySelector('h3')?.textContent,
          text: change.textContent,
        })),
      },
      {
        importedNotice: null,
        labels: [],
        changes: [
          {
            label: 'GitHub での変更',
            text: 'GitHub での変更+1 −1-A GitHub fictional paragraph.+A newer GitHub fictional paragraph.',
          },
        ],
      },
    )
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

    expectState(
      {
        message: document.querySelector('section[aria-label="PR"] p')
          ?.textContent,
        difference:
          document.querySelector('[aria-label="差分"]')?.textContent ?? null,
        contentButton: buttonState('内容を見る'),
      },
      {
        message: 'PR #14 は本文と同じ内容です (08:16 に更新)。 内容を見る',
        difference: null,
        contentButton: { label: '内容を見る', disabled: false },
      },
    )
  })

  it.each([
    {
      case: 'an open pull request',
      pullRequest: openPull,
      pullRequestUrl: openPull.url,
    },
    { case: 'no pull request', pullRequest: null, pullRequestUrl: null },
  ])(
    'records matching content for $case',
    async ({ pullRequest, pullRequestUrl }) => {
      const sharedContent = contentFor('# Sample body')
      fileResponses.push(
        response(
          fileResponse({ content: sharedContent, pull_request: pullRequest }),
        ),
      )
      renderPublish()
      await waitForReact(() => {
        if (getFileRequestCount() !== 1 || sharedArticleRecords.length !== 1) {
          throw new Error('Waiting for the shared file record')
        }
      })

      expect(sharedArticleRecords).toEqual([
        {
          id: 'sample-article',
          destinationId: 'sample-site',
          pullRequestUrl,
          content: sharedContent,
        },
      ])
    },
  )

  it('does not record content when the public article is missing', async () => {
    fileResponses.push(
      response(
        fileResponse({
          content: null,
          path: null,
          pull_request: null,
          sha: null,
        }),
      ),
    )
    renderPublish()
    await waitForButton('PR を作成')

    expectState(
      {
        fileRequests: getFileRequestCount(),
        sharedArticleRecords,
      },
      {
        fileRequests: 1,
        sharedArticleRecords: [],
      },
    )
  })

  it.each([
    { case: 'pending', failRefresh: false },
    { case: 'failed', failRefresh: true },
  ])(
    'does not record stale content while a refresh is $case',
    async ({ failRefresh }) => {
      fileResponses.push(response(fileResponse()))
      postResponses.push(response({ error: 'The file changed.' }, 409))
      const renderPublishState = renderPublish()
      await waitForButton('PR #14 を更新')

      let rejectFileResponse: ((error: Error) => void) | undefined
      pendingFileResponse = new Promise<Response>((_, reject) => {
        rejectFileResponse = reject
      })
      await clickButton('PR #14 を更新')
      await waitForReact(() => {
        if (getFileRequestCount() !== 2) {
          throw new Error('Waiting for the article refresh')
        }
      })

      if (failRefresh) {
        act(() => {
          rejectFileResponse?.(new Error('network unavailable'))
        })
        await waitForText('[role="alert"]', '! 公開先を確認できませんでした。')
      }

      renderPublishState.updateBody('Old body')
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
        await Promise.resolve()
      })

      expectState(
        {
          fileRequests: getFileRequestCount(),
          sharedArticleRecords,
        },
        {
          fileRequests: 2,
          sharedArticleRecords: [],
        },
      )
    },
  )

  it('keeps matching contents open after frontmatter is edited back to the PR value', async () => {
    fileResponses.push(
      response(fileResponse({ content: contentFor('# Sample body') })),
    )
    renderPublish()
    await waitForButton('内容を見る')
    await clickButton('内容を見る')
    const input = document.querySelector<HTMLTextAreaElement>('textarea')
    if (input === null) throw new Error('The frontmatter input is missing')
    input.focus()
    await fillTextbox(
      'frontmatter',
      `${articleFrontmatter}\nsummary: changed locally`,
    )
    await fillTextbox('frontmatter', articleFrontmatter)

    expectState(
      {
        editor: input.value,
        focused: document.activeElement === input,
        showCloseAction: buttonState('内容を閉じる'),
        difference: readDiffRows(),
      },
      {
        editor: articleFrontmatter,
        focused: true,
        showCloseAction: { label: '内容を閉じる', disabled: false },
        difference: [],
      },
    )
  })

  it('keeps the frontmatter editor open when an initial difference becomes a match', async () => {
    const remoteFrontmatter = 'title: "Remote title"\ndate: "2031-01-02"'
    fileResponses.push(
      response(
        fileResponse({
          content: contentFor('# Sample body', remoteFrontmatter),
        }),
      ),
    )
    renderPublish()
    await waitForButton('PR #14 を更新')
    const input = document.querySelector<HTMLTextAreaElement>('textarea')
    if (input === null) throw new Error('The frontmatter input is missing')
    input.focus()
    await fillTextbox('frontmatter', remoteFrontmatter)

    expectState(
      {
        editor: input.value,
        focused: document.activeElement === input,
        mounted: document.querySelector('textarea') === input,
        closeAction: buttonState('内容を閉じる'),
        difference: readDiffRows(),
      },
      {
        editor: remoteFrontmatter,
        focused: true,
        mounted: true,
        closeAction: { label: '内容を閉じる', disabled: false },
        difference: [],
      },
    )
  })

  it('closes matching pull request contents after updating the pull request', async () => {
    const updatedFrontmatter = `${articleFrontmatter}\nsummary: updated locally`
    const updatedContent = contentFor('# Sample body', updatedFrontmatter)
    fileResponses.push(
      response(fileResponse({ content: contentFor('# Sample body') })),
      response(
        fileResponse({ content: updatedContent, sha: 'fictional-new-sha' }),
      ),
    )
    renderPublish()
    await waitForButton('内容を見る')
    await clickButton('内容を見る')
    await fillTextbox('frontmatter', updatedFrontmatter)
    await waitForButton('PR #14 を更新')
    await clickButton('PR #14 を更新')
    await waitForText(
      'section[aria-label="PR"] p',
      'PR #14 は本文と同じ内容です (08:16 に更新)。 内容を見る',
    )

    expectState(
      {
        openAction: buttonState('内容を見る'),
        closeAction: buttonState('内容を閉じる'),
        editor:
          document.querySelector<HTMLTextAreaElement>('textarea')?.value ??
          null,
        post: requests.find(({ method }) => method === 'POST') ?? null,
      },
      {
        openAction: { label: '内容を見る', disabled: false },
        closeAction: null,
        editor: null,
        post: {
          method: 'POST',
          url: '/api/export/sample-site/articles/sample-article',
          body: {
            slug: 'sample-entry',
            content: updatedContent,
            sha: 'fictional-old-sha',
          },
        },
      },
    )
  })

  it('keeps matching merged pull request details open after a slug change', async () => {
    fileResponses.push(
      response(
        fileResponse({
          content: contentFor('# Sample body'),
        }),
      ),
      response(
        fileResponse({
          path: 'posts/other-entry.md',
          content: contentFor('# Sample body'),
          pull_request: mergedPull,
        }),
      ),
    )
    renderPublish()
    await waitForButton('内容を見る')
    await clickButton('内容を見る')
    await clickButton('slug を変更')
    await fillTextbox('slug', 'other-entry')
    await act(async () => userEvent.keyboard('{Enter}'))
    await waitForText('section[aria-label="PR"] p', 'PR #14 をマージしました。')

    expectState(
      {
        input: document.querySelector('textarea')?.value ?? null,
        mergeCopy: document.querySelector('section[aria-label="PR"] p')
          ?.textContent,
        requestCount: getFileRequestCount(),
      },
      {
        input: articleFrontmatter,
        mergeCopy: 'PR #14 をマージしました。',
        requestCount: 2,
      },
    )
  })

  it('shows no publish action when the matching article has no pull request', async () => {
    fileResponses.push(
      response(
        fileResponse({
          content: contentFor('# Sample body'),
          pull_request: null,
        }),
      ),
    )
    renderPublish()
    await waitForReact(() => {
      if (
        getFileRequestCount() !== 1 ||
        document.querySelector('textarea') === null
      ) {
        throw new Error('Waiting for the article details')
      }
    })

    expectState(
      {
        createButton: buttonState('PR を作成'),
        diff:
          document.querySelector('[aria-label="差分"]')?.textContent ?? null,
        frontmatterInput: document.querySelector('textarea')?.value ?? null,
        requestCount: getFileRequestCount(),
      },
      {
        createButton: null,
        diff: null,
        frontmatterInput: articleFrontmatter,
        requestCount: 1,
      },
    )
  })

  it('keeps the frontmatter editor mounted while MDX conversion is pending', async () => {
    const mdxDestination: ExportDestination = {
      ...destination,
      format: 'mdx',
    }
    const remoteFrontmatter = 'title: "Remote title"\ndate: "2031-01-02"'
    const body = '# Sample body'
    const remoteBody = await exportArticleBody(body, 'mdx').match(
      (body) => body,
      (error) => {
        throw error
      },
    )
    fileResponses.push(
      response(
        fileResponse({
          content: contentFor(remoteBody, remoteFrontmatter),
        }),
      ),
    )
    const rendered = renderPublish({}, { destinations: [mdxDestination] })
    await waitForButton('PR #14 を更新')
    const input = document.querySelector<HTMLTextAreaElement>('textarea')
    if (input === null) throw new Error('The frontmatter input is missing')
    input.focus()
    await fillTextbox('frontmatter', remoteFrontmatter)
    await waitForButton('内容を閉じる')
    const matchingState = {
      active: document.activeElement === input,
      editorValue: input.value,
      editorMounted: document.querySelector('textarea') === input,
      openContentButton: buttonState('内容を見る'),
      closeContentButton: buttonState('内容を閉じる'),
      difference: readDiffRows(),
    }
    rendered.updateBody('## Updated body')
    const pendingState = {
      active: document.activeElement === input,
      editorValue: input.value,
      editorMounted: document.querySelector('textarea') === input,
      updateButton: buttonState('PR #14 を更新'),
    }
    await waitForButton('PR #14 を更新')

    expectState(
      {
        matchingState,
        pendingState,
        convertedState: {
          active: document.activeElement === input,
          editorValue: input.value,
          editorMounted: document.querySelector('textarea') === input,
          difference: readDiffRows(),
          updateButton: buttonState('PR #14 を更新'),
        },
      },
      {
        matchingState: {
          active: true,
          editorValue: remoteFrontmatter,
          editorMounted: true,
          openContentButton: null,
          closeContentButton: { label: '内容を閉じる', disabled: false },
          difference: [],
        },
        pendingState: {
          active: true,
          editorValue: remoteFrontmatter,
          editorMounted: true,
          updateButton: null,
        },
        convertedState: {
          active: true,
          editorValue: remoteFrontmatter,
          editorMounted: true,
          difference: ['-# Sample body', '+## Updated body'],
          updateButton: { label: 'PR #14 を更新', disabled: false },
        },
      },
    )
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
    const expectedEditor = `${articleFrontmatter}\nsummary: edited locally`

    expectState(
      {
        active: document.activeElement === input,
        caret: input.selectionStart,
        editorLength: input.value.length,
        difference: readDiffRows(),
        publishButton: buttonState('PR #14 を更新'),
        fileRequests: getFileRequestCount(),
      },
      {
        active: true,
        caret: expectedEditor.length,
        editorLength: expectedEditor.length,
        difference: ['+summary: edited locally'],
        publishButton: { label: 'PR #14 を更新', disabled: false },
        fileRequests: 1,
      },
    )
  })

  it('uses the GitHub date for comparison while keeping the edited frontmatter value', async () => {
    fileResponses.push(
      response(
        fileResponse({
          content: contentFor(
            '# Sample body',
            'title: "Sample article"\ndate: "2031-01-02"',
          ),
          sha: 'fictional-refreshed-sha',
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
    expectState(
      {
        editor: input.value,
        difference: readDiffRows(),
        fileRequests: getFileRequestCount(),
        settingsUpdates,
      },
      {
        editor: expectedFrontmatter,
        difference: ["+summary: 'Local change'"],
        fileRequests: 1,
        settingsUpdates: [
          {
            id: 'sample-article',
            settings: { exportFrontmatter: expectedFrontmatter },
          },
        ],
      },
    )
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
            'title: "Sample article"\ndate: 2032-04-09',
          ),
        }),
      ),
    )
    renderPublish()
    await waitForButton('内容を見る')

    expectState(
      {
        message: document.querySelector('section[aria-label="PR"] p')
          ?.textContent,
        difference: readDiffRows(),
        publishButton: buttonState('PR #14 を更新'),
      },
      {
        message: 'PR #14 は本文と同じ内容です (08:16 に更新)。 内容を見る',
        difference: [],
        publishButton: null,
      },
    )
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

    expectState(
      {
        difference:
          document.querySelector('[aria-label="差分"]')?.textContent ?? null,
        publishButton: buttonState('PR #14 を更新'),
      },
      {
        difference: null,
        publishButton: { label: 'PR #14 を更新', disabled: false },
      },
    )
  })

  it('keeps the frontmatter editor open when a slug change matches GitHub', async () => {
    fileResponses.push(
      response(fileResponse({ content: contentFor('# Sample body') })),
      response(fileResponse({ content: contentFor('# Sample body') })),
    )
    renderPublish({ exportSlug: 'other-entry' })
    await waitForButton('PR #14 を更新')
    await clickButton('slug を変更')
    await fillTextbox('slug', 'sample-entry')
    await act(async () => userEvent.keyboard('{Enter}'))
    await waitForText(
      'section[aria-label="PR"] p',
      'PR #14 は本文と同じ内容です (08:16 に更新)。 内容を閉じる',
    )

    expectState(
      {
        editor: document.querySelector<HTMLTextAreaElement>('textarea')?.value,
        fileRequestCount: getFileRequestCount(),
        closeAction: buttonState('内容を閉じる'),
        publishAction: buttonState('PR #14 を更新'),
        settingsUpdates,
      },
      {
        editor: articleFrontmatter,
        fileRequestCount: 2,
        closeAction: { label: '内容を閉じる', disabled: false },
        publishAction: null,
        settingsUpdates: [
          {
            id: 'sample-article',
            settings: { exportSlug: 'sample-entry' },
          },
        ],
      },
    )
  })

  it('reads the destination after a missing date is entered', async () => {
    const datedDestination: ExportDestination = {
      ...destination,
      path_template: 'posts/{date}-{slug}.md',
      article_url_template: 'https://blog.example.test/posts/{date}-{slug}',
    }
    renderPublish(
      { exportFrontmatter: 'title: "Sample article"' },
      { destinations: [datedDestination] },
    )
    await waitForButton('PR を作成')
    const input = document.querySelector<HTMLTextAreaElement>('textarea')
    if (input === null) throw new Error('The frontmatter input is missing')
    input.focus()
    await fillTextbox(
      'frontmatter',
      'title: "Sample article"\ndate: "2026-01-15"',
    )
    await waitForButton('PR #14 を更新')

    expectState(
      {
        fileRequests: requests.filter(
          ({ method, url }) => method === 'GET' && !url.includes('/preview?'),
        ),
        button: buttonState('PR #14 を更新'),
        editorFocused: document.activeElement === input,
        editorMounted: document.querySelector('textarea') === input,
      },
      {
        fileRequests: [
          {
            method: 'GET',
            url: '/api/export/sample-site/articles/sample-article?slug=sample-entry&date=2026-01-15',
            body: null,
          },
        ],
        button: { label: 'PR #14 を更新', disabled: false },
        editorFocused: true,
        editorMounted: true,
      },
    )
  })

  it('does not re-read GitHub when a previously valid date is corrected', async () => {
    const datedDestination: ExportDestination = {
      ...destination,
      path_template: 'posts/{date}-{slug}.md',
    }
    fileResponses.push(
      response(
        fileResponse({
          path: null,
          content: null,
          sha: null,
          pull_request: null,
        }),
      ),
    )
    renderPublish(
      { exportFrontmatter: 'title: "Sample article"\ndate: "2032-04-09"' },
      { destinations: [datedDestination] },
    )
    await waitForButton('PR を作成')
    await fillTextbox('frontmatter', 'title: "Sample article"\ndate: invalid')
    await fillTextbox(
      'frontmatter',
      'title: "Sample article"\ndate: "2032-04-09"',
    )

    expectState(
      {
        fileRequests: getFileRequestCount(),
        publishButton: buttonState('PR を作成'),
      },
      {
        fileRequests: 1,
        publishButton: { label: 'PR を作成', disabled: false },
      },
    )
  })

  it('uses a date-prefixed slug for the API path and keeps its frontmatter date', async () => {
    const datedDestination: ExportDestination = {
      ...destination,
      path_template: 'posts/{date}-{slug}.md',
    }
    const datedArticle: Article = {
      ...article,
      exportSlug: '2031-04-07-sample-entry',
      exportFrontmatter: 'title: "Sample article"\ndate: 2030-12-31',
    }
    const sentContent = contentFor(
      '# Sample body',
      'title: "Sample article"\ndate: 2030-12-31',
    )
    fileResponses.push(
      response({
        path: null,
        content: null,
        sha: null,
        updated_at: null,
        pull_request: null,
        published: null,
      }),
      response(
        fileResponse({
          path: 'posts/2031-04-07-sample-entry.md',
          content: sentContent,
        }),
      ),
    )
    renderPublish(
      {},
      { article: datedArticle, destinations: [datedDestination] },
    )
    await waitForButton('PR を作成')
    await clickButton('PR を作成')
    await waitForText(
      'section[aria-label="PR"] p',
      'PR #14 は本文と同じ内容です (08:16 に更新)。 内容を見る',
    )

    expectState(
      {
        requests,
        settingsUpdates,
      },
      {
        requests: [
          {
            method: 'GET',
            url: '/api/export/sample-site/articles/sample-article?slug=sample-entry&date=2031-04-07',
            body: null,
          },
          {
            method: 'POST',
            url: '/api/export/sample-site/articles/sample-article',
            body: {
              date: '2031-04-07',
              slug: 'sample-entry',
              content: sentContent,
              sha: null,
            },
          },
          {
            method: 'GET',
            url: '/api/export/sample-site/articles/sample-article?slug=sample-entry&date=2031-04-07',
            body: null,
          },
        ],
        settingsUpdates: [
          {
            id: 'sample-article',
            settings: {
              exportFrontmatter: 'title: "Sample article"\ndate: 2030-12-31',
            },
          },
        ],
      },
    )
  })

  it('auto-selects one destination without saving generated frontmatter', async () => {
    const articleWithoutSettings: Article = {
      id: article.id,
      createdAt: article.createdAt,
      title: article.title,
      ...(article.exportSlug === undefined
        ? {}
        : { exportSlug: article.exportSlug }),
    }
    renderPublish({}, { article: articleWithoutSettings })
    await waitForButton('PR #14 を更新')
    const input = document.querySelector<HTMLTextAreaElement>('textarea')

    expectState(
      {
        destinationSelector:
          document.querySelector('[aria-label="公開先"]')?.textContent ?? null,
        frontmatter: input?.value ?? null,
        settingsUpdates,
        fileRequests: getFileRequestCount(),
      },
      {
        destinationSelector: null,
        frontmatter: 'title: {{ title }}\ndate: {{ date }}',
        settingsUpdates: [
          {
            id: 'sample-article',
            settings: { exportDestinationId: 'sample-site' },
          },
        ],
        fileRequests: 1,
      },
    )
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

    expectState(
      {
        fileRequests: getFileRequestCount(),
        editor: textarea.value,
        difference: readDiffRows(),
      },
      {
        fileRequests: 1,
        editor: `${articleFrontmatter}\nsummary: changed`,
        difference: ['+summary: changed', '-Old body', '+# Updated body'],
      },
    )
  })

  it('reads the selected destination when the publishing destination changes', async () => {
    const articleWithoutFrontmatter = { ...article }
    delete articleWithoutFrontmatter.exportFrontmatter
    const alternateDestination: ExportDestination = {
      ...destination,
      id: 'alternate-site',
      repository: 'example/notes',
      path_template: 'content/{slug}.md',
      frontmatter_template: 'title: {{ title }}\nsection: notes',
    }
    renderPublish(
      {},
      {
        article: articleWithoutFrontmatter,
        destinations: [destination, alternateDestination],
      },
    )
    await waitForButton('PR #14 を更新')
    await clickButton('変更')
    await act(async () => {
      await page.getByRole('option', { name: 'alternate-site' }).click()
    })
    await waitForReact(() => {
      if (getFileRequestCount() !== 2) {
        throw new Error('Waiting for the selected destination')
      }
    })

    expectState(
      {
        fileRequests: requests.filter(
          ({ method, url }) => method === 'GET' && !url.includes('/preview?'),
        ),
        frontmatter:
          document.querySelector<HTMLTextAreaElement>('textarea')?.value,
        settingsUpdates,
        destinationButton: buttonState('変更'),
      },
      {
        fileRequests: [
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
        ],
        frontmatter: 'title: {{ title }}\nsection: notes',
        settingsUpdates: [
          {
            id: 'sample-article',
            settings: { exportDestinationId: 'alternate-site' },
          },
        ],
        destinationButton: { label: '変更', disabled: false },
      },
    )
  })

  it('restores destination focus after checking an existing MDX article', async () => {
    const mdxDestination: ExportDestination = {
      ...destination,
      id: 'alternate-site',
      repository: 'example/notes',
      format: 'mdx',
    }
    const body = 'An existing article.\n\nhttps://example.test/path'
    const exportedBody = await exportArticleBody(body, 'mdx').match(
      (content) => content,
      (error) => {
        throw error
      },
    )
    const existingMdxContent = prependArticleFrontmatter(
      articleFrontmatter,
      exportedBody,
    )
    fileResponses.push(
      response(fileResponse({ content: contentFor(body) })),
      response(fileResponse({ content: existingMdxContent })),
    )
    renderPublish({}, { body, destinations: [destination, mdxDestination] })
    await waitForText(
      'section[aria-label="PR"] p',
      'PR #14 は本文と同じ内容です (08:16 に更新)。 内容を見る',
    )
    await clickButton('内容を見る')
    await waitForButton('変更')
    await clickButton('変更')
    await act(async () => {
      await page.getByRole('option', { name: 'alternate-site' }).click()
    })
    await waitForReact(() => {
      if (getFileRequestCount() !== 2) {
        throw new Error('Waiting for the existing MDX article check')
      }
    })
    await waitForText(
      'section[aria-label="PR"] p',
      'PR #14 は本文と同じ内容です (08:16 に更新)。 内容を閉じる',
    )
    await waitForButtonFocus('変更')

    expectState(
      {
        focusedButton: document.activeElement?.textContent ?? null,
        fileRequests: requests.filter(
          ({ method, url }) => method === 'GET' && !url.includes('/preview?'),
        ),
        settingsUpdates,
      },
      {
        focusedButton: '変更',
        fileRequests: [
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
        ],
        settingsUpdates: [
          {
            id: 'sample-article',
            settings: { exportDestinationId: 'alternate-site' },
          },
        ],
      },
    )
  })

  it('keeps YAML closed after switching from a destination without fields', async () => {
    const articleWithoutFrontmatter = { ...article }
    delete articleWithoutFrontmatter.exportFrontmatter
    const destinationWithFields: ExportDestination = {
      ...destination,
      id: 'alternate-site',
      repository: 'example/notes',
      path_template: 'content/{slug}.md',
      frontmatter_fields: [
        { key: 'sample-summary', label: 'Summary', type: 'text' },
      ],
    }
    renderPublish(
      {},
      {
        article: articleWithoutFrontmatter,
        destinations: [destination, destinationWithFields],
      },
    )
    await waitForButton('PR #14 を更新')
    await clickButton('変更')
    await act(async () => {
      await page.getByRole('option', { name: 'alternate-site' }).click()
    })
    await waitForReact(() => {
      if (getFileRequestCount() !== 2)
        throw new Error('Waiting for the selected destination')
    })

    expectState(
      {
        card: document.querySelector('section[aria-label="記事の情報"]')
          ?.textContent,
        textarea: document.querySelector('textarea'),
        yaml: buttonState('YAML を開く'),
      },
      {
        card: 'Summaryなし',
        textarea: null,
        yaml: { label: 'YAML を開く', disabled: false },
      },
    )
  })

  it('lets the user select a configured destination after the saved one is unavailable', async () => {
    let resolveFileResponse: ((response: Response) => void) | undefined
    pendingFileResponse = new Promise<Response>((resolve) => {
      resolveFileResponse = resolve
    })
    renderPublish({ exportDestinationId: 'removed-site' })
    await waitForReact(() => {
      if (
        document.querySelector('[aria-label="公開先"]') === null ||
        document.querySelector('[role="status"]')?.textContent !==
          '保存済みの公開先は利用できません。公開先を選び直してください。'
      ) {
        throw new Error('Waiting for the unavailable destination message')
      }
    })
    const beforeSelection = {
      destination: document.querySelector('[aria-label="公開先"]')?.textContent,
      fileRequestCount: getFileRequestCount(),
      options: document.querySelectorAll('[role="option"]').length,
      settingsUpdates: [...settingsUpdates],
      statusMessages: [...document.querySelectorAll('[role="status"]')].map(
        ({ textContent }) => textContent,
      ),
    }
    await act(async () => {
      await userEvent.click(page.getByRole('combobox', { name: '公開先' }))
      await userEvent.keyboard('{ArrowDown}')
    })
    await waitForReact(() => {
      if (
        document
          .querySelector('[aria-label="公開先"]')
          ?.getAttribute('aria-expanded') !== 'true'
      ) {
        throw new Error('Waiting for the available destination')
      }
    })
    await act(async () => {
      await page.getByRole('option', { name: 'sample-site' }).click()
    })
    await waitForReact(() => {
      if (getFileRequestCount() !== 1) {
        throw new Error('Waiting for the replacement destination')
      }
    })
    const initialComparison = {
      status: document.querySelector('[role="status"]')?.textContent ?? null,
      destination:
        document.querySelector('[aria-label="公開先"]')?.textContent ?? null,
      frontmatterInput: document.querySelector('textarea')?.value ?? null,
      details:
        document.querySelector('section[aria-label="PR"] > div')?.textContent ??
        null,
      publishButton: buttonState('PR を作成'),
    }
    act(() => {
      resolveFileResponse?.(Response.json(fileResponse()))
    })
    await waitForButton('PR #14 を更新')
    await waitForButtonFocus('変更')

    expectState(
      {
        beforeSelection,
        initialComparison,
        afterSelection: {
          destinationButton: buttonState('変更'),
          focusedDestinationButton: document.activeElement?.textContent ?? null,
          fileRequests: requests.filter(
            ({ method, url }) => method === 'GET' && !url.includes('/preview?'),
          ),
          statusMessages: [...document.querySelectorAll('[role="status"]')].map(
            ({ textContent }) => textContent,
          ),
          settingsUpdates,
        },
      },
      {
        beforeSelection: {
          destination: '公開先を選択',
          fileRequestCount: 0,
          options: 0,
          settingsUpdates: [],
          statusMessages: [
            '保存済みの公開先は利用できません。公開先を選び直してください。',
          ],
        },
        initialComparison: {
          status: '公開先と本文を比べています…',
          destination: null,
          frontmatterInput: null,
          details: null,
          publishButton: null,
        },
        afterSelection: {
          destinationButton: { label: '変更', disabled: false },
          focusedDestinationButton: '変更',
          fileRequests: [
            {
              method: 'GET',
              url: '/api/export/sample-site/articles/sample-article?slug=sample-entry',
              body: null,
            },
          ],
          statusMessages: [],
          settingsUpdates: [
            {
              id: 'sample-article',
              settings: { exportDestinationId: 'sample-site' },
            },
          ],
        },
      },
    )
  })

  it('closes the destination picker without changing the selection', async () => {
    const articleWithoutFrontmatter = { ...article }
    delete articleWithoutFrontmatter.exportFrontmatter
    renderPublish(
      {},
      {
        article: articleWithoutFrontmatter,
        destinations: [
          destination,
          {
            ...destination,
            id: 'alternate-site',
            repository: 'example/notes',
          },
        ],
      },
    )
    await waitForButton('PR #14 を更新')
    await clickButton('変更')
    await act(async () => {
      await userEvent.keyboard('{Escape}')
    })
    await waitForButtonFocus('変更')

    expectState(
      {
        picker:
          document.querySelector('[aria-label="公開先"]')?.textContent ?? null,
        focusedDestinationButton: document.activeElement?.textContent ?? null,
        destinationButton: buttonState('変更'),
        fileRequestCount: getFileRequestCount(),
      },
      {
        picker: null,
        focusedDestinationButton: '変更',
        destinationButton: { label: '変更', disabled: false },
        fileRequestCount: 1,
      },
    )
  })

  it('adopts frontmatter received from sync after opening the publish screen', async () => {
    const articleWithoutFrontmatter = { ...article }
    delete articleWithoutFrontmatter.exportFrontmatter
    const rendered = renderPublish({}, { article: articleWithoutFrontmatter })
    await waitForButton('PR #14 を更新')
    rendered.updateArticle({
      ...articleWithoutFrontmatter,
      exportFrontmatter: 'title: "Synced title"\ndate: "2026-01-14"',
    })
    await waitForReact(() => {
      if (
        document.querySelector<HTMLTextAreaElement>('textarea')?.value !==
        'title: "Synced title"\ndate: "2026-01-14"'
      ) {
        throw new Error('Waiting for synced frontmatter')
      }
    })
    const input = document.querySelector<HTMLTextAreaElement>('textarea')

    expectState(
      {
        frontmatter: input?.value ?? null,
        fileRequests: getFileRequestCount(),
        settingsUpdates,
      },
      {
        frontmatter: 'title: "Synced title"\ndate: "2026-01-14"',
        fileRequests: 1,
        settingsUpdates: [],
      },
    )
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

    expectState(
      {
        requests,
        reloadPulls: reloadPulls.mock.calls,
        settingsUpdates,
        sharedArticleRecords,
      },
      {
        requests: [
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
          {
            method: 'POST',
            url: '/api/ogp',
            body: { url: 'https://preview.example.test/sample-entry' },
          },
        ],
        reloadPulls: [[]],
        settingsUpdates: [],
        sharedArticleRecords: [
          {
            id: 'sample-article',
            destinationId: 'sample-site',
            pullRequestUrl: openPull.url,
            content: sentContent,
          },
          {
            id: 'sample-article',
            destinationId: 'sample-site',
            pullRequestUrl: openPull.url,
            content:
              "---\ntitle: 'Sample article'\ndate: '2032-04-09'\n---\n\n# Sample body",
          },
        ],
      },
    )
  })

  it('records a successful publish after the publish screen closes', async () => {
    const sentContent = contentFor('# Sample body')
    pendingPostResponse = new Promise((resolve) => {
      resolvePostResponse = resolve
    })
    renderPublish()
    await waitForButton('PR #14 を更新')
    await clickButton('PR #14 を更新')
    await waitForReact(() => {
      if (getPublishRequestCount() !== 1) {
        throw new Error('Waiting for the publish request')
      }
    })
    act(() => root?.unmount())
    const resolve = resolvePostResponse
    if (resolve === undefined) {
      throw new Error('The publish response resolver is missing')
    }
    await act(async () => {
      resolve(Response.json({ url: 'https://example.test/pull/12' }))
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(sharedArticleRecords).toEqual([
      {
        id: 'sample-article',
        destinationId: 'sample-site',
        pullRequestUrl: 'https://example.test/pull/12',
        content: sentContent,
      },
    ])
  })

  it('shows and publishes the MDX spelling preserved from unchanged blocks', async () => {
    const mdxDestination: ExportDestination = {
      ...destination,
      format: 'mdx',
    }
    const body = 'Updated body\n\nhttps://example.test/path'
    const remoteContent = contentFor('Prior body\n\nhttps://example.test/path')
    const sentContent = contentFor(body)
    fileResponses.push(
      response(fileResponse({ content: remoteContent })),
      response(
        fileResponse({ content: sentContent, sha: 'fictional-new-sha' }),
      ),
    )
    renderPublish({}, { destinations: [mdxDestination], body })
    await waitForButton('PR #14 を更新')
    const difference = readDiffRows()
    await clickButton('PR #14 を更新')
    await waitForText(
      'section[aria-label="PR"] p',
      'PR #14 は本文と同じ内容です (08:16 に更新)。 内容を見る',
    )

    expectState(
      {
        difference,
        posts: requests.filter(({ method }) => method === 'POST'),
      },
      {
        difference: ['-Prior body', '+Updated body'],
        posts: [
          {
            method: 'POST',
            url: '/api/export/sample-site/articles/sample-article',
            body: {
              slug: 'sample-entry',
              content: sentContent,
              sha: 'fictional-old-sha',
            },
          },
        ],
      },
    )
  })

  it('finishes the PR update while preview status is still loading', async () => {
    const previewDestination: ExportDestination = {
      ...destination,
      article_url_template: 'https://blog.example.test/posts/{slug}',
    }
    const sentContent = contentFor('# Sample body')
    fileResponses.push(
      response(fileResponse()),
      response(
        fileResponse({ content: sentContent, sha: 'fictional-new-sha' }),
      ),
    )
    previewResponses.push(response({ preview: { status: 'building' } }))
    renderPublish({}, { destinations: [previewDestination] })
    await waitForButton('PR #14 を更新')
    pendingPreviewResponse = new Promise<Response>(() => {})
    await clickButton('PR #14 を更新')
    await waitForReact(() => {
      if (
        getFileRequestCount() !== 2 ||
        requests.filter(({ url }) => url.includes('/preview?')).length !== 2 ||
        document.querySelector('[role="status"]')?.textContent ===
          'PR #14 を更新しています…'
      ) {
        throw new Error('Waiting for the PR update to finish')
      }
    })

    expectState(
      {
        busyStatus:
          document.querySelector('[role="status"]')?.textContent ?? null,
        fileRequests: getFileRequestCount(),
        previewRequests: requests.filter(({ url }) =>
          url.includes('/preview?'),
        ),
        sameContent: document.querySelector('section[aria-label="PR"] p')
          ?.textContent,
      },
      {
        busyStatus: null,
        fileRequests: 2,
        previewRequests: [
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
        ],
        sameContent: 'PR #14 は本文と同じ内容です (08:16 に更新)。 内容を見る',
      },
    )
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

  it('saves the resolved date before creating a new pull request with a null sha', async () => {
    const templateFrontmatter = 'title: {{ title }}\ndate: {{ date }}'
    const resolvedContent = contentFor(
      '# Sample body',
      'title: "Sample article"\ndate: "2026-01-15"',
    )
    const templateArticle: Article = {
      ...article,
      exportFrontmatter: templateFrontmatter,
    }
    fileResponses.push(
      response({
        path: null,
        content: null,
        sha: null,
        updated_at: null,
        pull_request: null,
        published: null,
      }),
      response(fileResponse({ content: resolvedContent })),
    )
    renderPublish({}, { article: templateArticle })
    await waitForButton('PR を作成')
    const frontmatterBeforePublish =
      document.querySelector<HTMLTextAreaElement>('textarea')?.value
    await clickButton('PR を作成')
    await waitForText(
      'section[aria-label="PR"] p',
      'PR #14 は本文と同じ内容です (08:16 に更新)。 内容を見る',
    )
    expectState(
      {
        frontmatterBeforePublish,
        pullRequests: requests.filter(({ method }) => method === 'POST'),
        settingsUpdates,
      },
      {
        frontmatterBeforePublish: templateFrontmatter,
        pullRequests: [
          {
            method: 'POST',
            url: '/api/export/sample-site/articles/sample-article',
            body: {
              slug: 'sample-entry',
              content: resolvedContent,
              sha: null,
            },
          },
        ],
        settingsUpdates: [
          {
            id: 'sample-article',
            settings: {
              exportFrontmatter: 'title: {{ title }}\ndate: "2026-01-15"',
            },
          },
        ],
      },
    )
  })

  it('does not create a pull request when saving its frontmatter fails', async () => {
    const templateFrontmatter = 'title: {{ title }}\ndate: {{ date }}'
    const templateArticle: Article = {
      ...article,
      exportFrontmatter: templateFrontmatter,
    }
    fileResponses.push(
      response({
        path: null,
        content: null,
        sha: null,
        updated_at: null,
        pull_request: null,
        published: null,
      }),
    )
    renderPublish({}, { article: templateArticle })
    await waitForButton('PR を作成')
    settingsUpdateError = new SyncClientError(
      '設定を保存できませんでした。',
      undefined,
    )
    await clickButton('PR を作成')
    await waitForText('[role="alert"]', '設定を保存できませんでした。')
    const input = document.querySelector<HTMLTextAreaElement>('textarea')
    if (input === null) throw new Error('The frontmatter input is missing')

    expectState(
      {
        input: input.value,
        alert: document.querySelector('[role="alert"]')?.textContent,
        posts: requests.filter(({ method }) => method === 'POST'),
        settingsUpdates,
      },
      {
        input: templateFrontmatter,
        alert: '設定を保存できませんでした。',
        posts: [],
        settingsUpdates: [
          {
            id: 'sample-article',
            settings: {
              exportFrontmatter: 'title: {{ title }}\ndate: "2026-01-15"',
            },
          },
        ],
      },
    )
  })

  it('does not request GitHub when MDX conversion fails', async () => {
    const mdxDestination: ExportDestination = {
      ...destination,
      format: 'mdx',
    }
    exportFailure.active = true
    renderPublish({}, { destinations: [mdxDestination] })
    await waitForText('[role="alert"]', 'MDX 形式に変換できませんでした。')

    expectState(
      {
        alert: document.querySelector('[role="alert"]')?.textContent,
        requests,
        publishButtons: [
          buttonState('PR を作成'),
          buttonState('PR #14 を更新'),
        ],
      },
      {
        alert: 'MDX 形式に変換できませんでした。',
        requests: [],
        publishButtons: [null, null],
      },
    )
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

    expectState(
      {
        alert: document.querySelector('[role="alert"]')?.textContent,
        publishButton: buttonState('PR #14 を更新'),
        posts: requests.filter(({ method }) => method === 'POST'),
        sharedArticleRecords,
      },
      {
        alert: 'PR を作成できませんでした: server failed',
        publishButton: { label: 'PR #14 を更新', disabled: false },
        posts: [
          {
            method: 'POST',
            url: '/api/export/sample-site/articles/sample-article',
            body: {
              slug: 'sample-entry',
              content: contentFor('# Sample body'),
              sha: 'fictional-old-sha',
            },
          },
        ],
        sharedArticleRecords: [],
      },
    )
  })

  it('refreshes after a 409 and asks how to handle the GitHub change', async () => {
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

    expectState(
      {
        fileRequests: getFileRequestCount(),
        posts: requests.filter(({ method }) => method === 'POST'),
        difference: readDiffRows(),
        importNotice: readImportNoticeState(),
        publishButton: buttonState('取り込まずに PR を更新'),
        alert: document.querySelector('[role="alert"]')?.textContent,
      },
      {
        fileRequests: 2,
        posts: [
          {
            method: 'POST',
            url: '/api/export/sample-site/articles/sample-article',
            body: {
              slug: 'sample-entry',
              content: contentFor('# Sample body'),
              sha: 'fictional-old-sha',
            },
          },
        ],
        difference: [],
        importNotice: {
          labels: [],
          choices: [
            { label: 'GitHub の内容を残す', checked: 'false' },
            { label: '本文の内容を残す', checked: 'false' },
          ],
          importButton: { label: '本文に取り込む', disabled: true },
        },
        publishButton: { label: '取り込まずに PR を更新', disabled: false },
        alert:
          '公開先のファイルが変更されています。最新の差分を取り直しました。',
      },
    )
  })

  it('keeps the first publish date when retrying a conflict the next day', async () => {
    const templateFrontmatter = 'title: {{ title }}\ndate: {{ date }}'
    const datedDestination: ExportDestination = {
      ...destination,
      path_template: 'posts/{date}-{slug}.md',
    }
    const templatedArticle: Article = {
      ...article,
      exportFrontmatter: templateFrontmatter,
    }
    const resolvedContent = contentFor(
      '# Sample body',
      'title: "Sample article"\ndate: "2026-01-15"',
    )
    fileResponses.push(
      response({
        path: null,
        content: null,
        sha: null,
        updated_at: null,
        pull_request: null,
        published: null,
      }),
      response(
        fileResponse({
          path: null,
          content: null,
          sha: null,
          updated_at: null,
        }),
      ),
      response(
        fileResponse({
          path: 'posts/2026-01-15-sample-entry.md',
          content: resolvedContent,
          sha: 'fictional-retried-sha',
        }),
      ),
    )
    postResponses.push(
      response({ error: 'The file changed.' }, 409),
      response({ url: 'https://github.com/example/blog/pull/14' }),
    )
    renderPublish(
      {},
      { article: templatedArticle, destinations: [datedDestination] },
    )
    await waitForButton('PR を作成')
    vi.setSystemTime(new Date(2026, 0, 16, 9, 5))
    await clickButton('PR を作成')
    await waitForText(
      '[role="alert"]',
      '公開先のファイルが変更されています。最新の差分を取り直しました。',
    )
    await clickButton('PR #14 を更新')
    await waitForText(
      'section[aria-label="PR"] p',
      'PR #14 は本文と同じ内容です (2026-01-15 08:16 に更新)。 内容を見る',
    )

    expectState(
      {
        posts: requests.filter(({ method }) => method === 'POST'),
        settingsUpdates,
      },
      {
        posts: [
          {
            method: 'POST',
            url: '/api/export/sample-site/articles/sample-article',
            body: {
              date: '2026-01-15',
              slug: 'sample-entry',
              content: resolvedContent,
              sha: null,
            },
          },
          {
            method: 'POST',
            url: '/api/export/sample-site/articles/sample-article',
            body: {
              date: '2026-01-15',
              slug: 'sample-entry',
              content: resolvedContent,
              sha: null,
            },
          },
        ],
        settingsUpdates: [
          {
            id: 'sample-article',
            settings: {
              exportFrontmatter: 'title: {{ title }}\ndate: "2026-01-15"',
            },
          },
          {
            id: 'sample-article',
            settings: {
              exportFrontmatter: 'title: {{ title }}\ndate: "2026-01-15"',
            },
          },
        ],
      },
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
        readImportNoticeState()?.choices.length !== 2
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
    const latestImportNotice = readImportNoticeState()
    fileResponses.push(
      response(
        fileResponse({
          path: 'posts/latest-entry.md',
          content: contentFor('# Sample body'),
          sha: 'fictional-published-sha',
        }),
      ),
    )
    await clickButton('取り込まずに PR を更新')
    await waitForReact(() => {
      if (requests.filter(({ method }) => method === 'POST').length !== 1) {
        throw new Error('Waiting for the pull request update')
      }
    })

    expectState(
      {
        importNotice: latestImportNotice,
        posts: requests.filter(({ method }) => method === 'POST'),
        settingsUpdates,
      },
      {
        importNotice: {
          labels: [],
          choices: [
            { label: 'GitHub の内容を残す', checked: 'false' },
            { label: '本文の内容を残す', checked: 'false' },
          ],
          importButton: { label: '本文に取り込む', disabled: true },
        },
        posts: [
          {
            method: 'POST',
            url: '/api/export/sample-site/articles/sample-article',
            body: {
              slug: 'latest-entry',
              content: contentFor('# Sample body'),
              sha: 'fictional-latest-sha',
            },
          },
        ],
        settingsUpdates: [
          { id: 'sample-article', settings: { exportSlug: 'earlier-entry' } },
          { id: 'sample-article', settings: { exportSlug: 'latest-entry' } },
        ],
      },
    )
  })

  it('clears the 409 message when the refreshed file already matches', async () => {
    fileResponses.push(
      response(fileResponse()),
      response(
        fileResponse({
          content: contentFor(
            '# Sample body',
            'title: "Sample article"\ndate: "2031-01-02"',
          ),
        }),
      ),
    )
    postResponses.push(response({ error: 'The file changed.' }, 409))
    renderPublish()
    await waitForButton('PR #14 を更新')
    await clickButton('PR #14 を更新')
    await waitForReact(() => {
      if (getFileRequestCount() !== 2)
        throw new Error('Waiting for the refreshed file')
    })

    expectState(
      {
        alert: document.querySelector('[role="alert"]')?.textContent ?? null,
        message: document.querySelector('section[aria-label="PR"] p')
          ?.textContent,
        fileRequests: getFileRequestCount(),
      },
      {
        alert: null,
        message: 'PR #14 は本文と同じ内容です (08:16 に更新)。 内容を見る',
        fileRequests: 2,
      },
    )
  })

  it('clears a 409 message when only the MDX URL spelling differs after refresh', async () => {
    const mdxDestination: ExportDestination = {
      ...destination,
      format: 'mdx',
    }
    const body = 'Sample body\n\nhttps://example.test/path'
    const exportedBody = await exportArticleBody(body, 'mdx').match(
      (content) => content,
      (error) => {
        throw error
      },
    )
    fileResponses.push(
      response(fileResponse({ content: contentFor('Prior body') })),
      response(fileResponse({ content: contentFor(body) })),
    )
    postResponses.push(response({ error: 'The file changed.' }, 409))
    renderPublish({}, { destinations: [mdxDestination], body })
    await waitForButton('PR #14 を更新')
    await clickButton('PR #14 を更新')
    await waitForText(
      'section[aria-label="PR"] p',
      'PR #14 は本文と同じ内容です (08:16 に更新)。 内容を見る',
    )

    expectState(
      {
        alert: document.querySelector('[role="alert"]')?.textContent ?? null,
        difference: readDiffRows(),
        fileRequests: getFileRequestCount(),
        posts: requests.filter(({ method }) => method === 'POST'),
      },
      {
        alert: null,
        difference: [],
        fileRequests: 2,
        posts: [
          {
            method: 'POST',
            url: '/api/export/sample-site/articles/sample-article',
            body: {
              slug: 'sample-entry',
              content: contentFor(exportedBody),
              sha: 'fictional-old-sha',
            },
          },
        ],
      },
    )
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

    expectState(
      {
        fileRequests: requests.filter(
          ({ method, url }) => method === 'GET' && !url.includes('/preview?'),
        ),
        settingsUpdates,
      },
      {
        fileRequests: [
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
        ],
        settingsUpdates: [
          { id: 'sample-article', settings: { exportSlug: 'other-entry' } },
        ],
      },
    )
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
            'title: "Sample article"\ndate: 2032-04-09',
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
            'title: "Sample article"\ndate: 2032-04-09',
          ),
          sha: 'fictional-dated-sha',
        },
      },
    ])
  })

  it('shows the original publication details while the correction pull request is open', async () => {
    const { publishedDate } = await renderPublishedDatedArticle()
    const textarea = document.querySelector<HTMLTextAreaElement>('textarea')
    expectState(
      {
        frontmatter: textarea?.value,
        publishedMessage: document.querySelector('section[aria-label="PR"]')
          ?.parentElement?.previousElementSibling?.textContent,
        slugRow: document
          .querySelector('section[aria-label="PR"] dl')
          ?.children.item(2)?.textContent,
        destinationChange: buttonState('変更'),
        note: document.querySelector<HTMLElement>(
          '.article-publish-frontmatter-note',
        )?.innerText,
      },
      {
        frontmatter: `title: {{ title }}\ndate: ${publishedDate}`,
        publishedMessage: '2031-01-02 14:05 (+09:00) に公開しました。',
        slugRow: 'slugsample-entry公開済みのため変えられません',
        destinationChange: null,
        note: '{{ title }} は、書き出すときに記事のタイトルに変わります。\ndate は初回の公開日時のまま変えられません。',
      },
    )
  })

  it('reads the locked visible YAML when the published date is missing', async () => {
    const { publishedDate, updateArticle } = await renderPublishedDatedArticle(
      'title: {{ title }}\ndate: {{ date }}\nsample-summary: {{ title }}',
      [{ key: 'sample-summary', label: 'Summary', type: 'text' }],
    )
    updateArticle({
      ...article,
      exportFrontmatter: 'title: {{ title }}\nsample-summary: {{ title }}',
    })
    await clickButton('YAML を開く')
    await waitForReact(() => {
      const textarea = document.querySelector<HTMLTextAreaElement>('textarea')
      if (
        textarea === null ||
        !textarea.value.includes(`date: ${publishedDate}`)
      ) {
        throw new Error('Waiting for the published date to appear in YAML')
      }
    })
    const textarea = document.querySelector<HTMLTextAreaElement>('textarea')

    expectState(
      {
        card:
          document.querySelector('section[aria-label="記事の情報"]')
            ?.textContent ?? null,
        frontmatter: textarea?.value,
        issue: [...document.querySelectorAll('[role="alert"]')].map(
          ({ textContent }) => textContent,
        ),
      },
      {
        card: 'Sample article',
        frontmatter: `title: {{ title }}\nsample-summary: {{ title }}\ndate: ${publishedDate}`,
        issue: [],
      },
    )
  })

  it('reports YAML errors on the locked visible line after duplicate dates are removed', async () => {
    const { publishedDate } = await renderPublishedDatedArticle(
      'title: {{ title }}\ndate: 2032-04-09\ndate: 2033-05-10\nsample-summary: Sample summary\nextra: "abc" def',
      [{ key: 'sample-summary', label: 'Summary', type: 'text' }],
    )
    const textarea = document.querySelector<HTMLTextAreaElement>('textarea')

    expectState(
      {
        card:
          document.querySelector('section[aria-label="記事の情報"]')
            ?.textContent ?? null,
        frontmatter: textarea?.value,
        issue: document.querySelector('[role="alert"]')?.textContent,
      },
      {
        card: null,
        frontmatter: `title: {{ title }}\ndate: ${publishedDate}\nsample-summary: Sample summary\nextra: "abc" def`,
        issue: '! YAML の 4 行目を読めません。直すと、カードの表示に戻ります。',
      },
    )
  })

  it('hides the destination change control when a published path differs from the target', async () => {
    fileResponses.push(
      response(
        fileResponse({
          published: {
            path: 'archive/previous-entry.md',
            date: '2031-01-02T14:05:00+09:00',
          },
        }),
      ),
    )
    renderPublish()
    await waitForButton('PR #14 を更新')

    expectState(
      {
        destinationRow: document
          .querySelector('section[aria-label="PR"] dl')
          ?.children.item(1)?.textContent,
        slugChange:
          document.querySelector('button[aria-label="slug を変更"]') !== null,
      },
      {
        destinationRow: 'example/blog · main',
        slugChange: true,
      },
    )
  })

  it('keeps the first publication details when a published article has no open pull request', async () => {
    fileResponses.push(
      response(
        fileResponse({
          pull_request: null,
          published: {
            path: 'posts/sample-entry.md',
            date: '2032-04-09T05:16:00+09:00',
          },
        }),
      ),
    )
    renderPublish()
    const expected =
      'PR を作ると、公開できるようになります。公開日時と URL は初回のまま変わりません。'
    await waitForReact(() => {
      const section = document.querySelector('section[aria-label="本番公開"]')
      const message = [...(section?.querySelectorAll('p') ?? [])].find(
        ({ textContent }) => textContent === expected,
      )?.textContent
      if (message !== expected) {
        throw new Error('Waiting for the published article publication copy')
      }
    })

    expectState(
      {
        message: [
          ...document.querySelectorAll('section[aria-label="本番公開"] p'),
        ].find(({ textContent }) => textContent === expected)?.textContent,
      },
      { message: expected },
    )
  })

  it('explains the two retained edits when a published article and its body changed', async () => {
    const baselineContent = contentFor('An earlier fictional paragraph.')
    const githubContent = contentFor('A GitHub fictional paragraph.')
    fileResponses.push(
      response(
        fileResponse({
          content: githubContent,
          pull_request: null,
          published: {
            path: 'posts/sample-entry.md',
            date: '2032-04-09T05:16:00+09:00',
          },
        }),
      ),
    )
    renderPublish(
      {},
      {
        body: 'An article-only fictional paragraph.',
        baselineContent,
      },
    )
    await waitForButton('取り込まずに PR を作成')
    const summary = document.querySelector(
      'section[aria-label="公開先からの変更"] > p',
    )?.textContent
    const warning = [
      ...document.querySelectorAll('section[aria-label="公開先からの変更"] p'),
    ].find(({ textContent }) =>
      textContent.startsWith('あと 1 件選ぶと、取り込めます。'),
    )?.textContent

    expectState(
      { summary, warning },
      {
        summary: '! 公開済みの記事と本文の両方に変更があります。 内容を見る',
        warning:
          'あと 1 件選ぶと、取り込めます。取り込むと、どちらの変更も残ります。取り込まずに公開すると、GitHub での変更は消えます。',
      },
    )
  })

  it('rejects deleting or changing the published date in frontmatter', async () => {
    const { publishedDate } = await renderPublishedDatedArticle()
    await fillTextbox('frontmatter', 'title: "Edited article"')
    const dateAfterDelete =
      document.querySelector<HTMLTextAreaElement>('textarea')?.value
    await fillTextbox(
      'frontmatter',
      `title: "Edited article"\ndate: 2034-08-09\ndate: 2035-09-10`,
    )
    const dateAfterChange =
      document.querySelector<HTMLTextAreaElement>('textarea')?.value
    expectState(
      {
        afterDelete: dateAfterDelete,
        afterChange: dateAfterChange,
        settingsUpdates,
      },
      {
        afterDelete: `title: {{ title }}\ndate: ${publishedDate}`,
        afterChange: `title: {{ title }}\ndate: ${publishedDate}`,
        settingsUpdates: [],
      },
    )
  })

  it('ends slug editing after the selected destination reports a published path', async () => {
    const alternateDestination: ExportDestination = {
      ...destination,
      id: 'alternate-site',
      repository: 'example/notes',
    }
    fileResponses.push(response(fileResponse({ published: null })))
    renderPublish({}, { destinations: [destination, alternateDestination] })
    await waitForButton('PR #14 を更新')
    await clickButton('slug を変更')

    let resolvePublishedFileResponse: ((response: Response) => void) | undefined
    pendingFileResponse = new Promise<Response>((resolve) => {
      resolvePublishedFileResponse = resolve
    })
    await clickButton('変更')
    await waitForReact(() => {
      if (
        document
          .querySelector('[aria-label="公開先"]')
          ?.getAttribute('aria-expanded') !== 'true'
      ) {
        throw new Error('Waiting for the alternate destination')
      }
    })
    await act(async () => {
      await userEvent.keyboard('{ArrowDown}')
    })
    await act(async () => {
      await page.getByRole('option', { name: 'alternate-site' }).click()
    })
    await waitForReact(() => {
      if (getFileRequestCount() !== 2)
        throw new Error('Waiting for the selected destination check')
    })
    act(() => {
      resolvePublishedFileResponse?.(
        Response.json(
          fileResponse({
            content: contentFor('Old body'),
            published: { path: 'posts/sample-entry.md', date: null },
          }),
        ),
      )
    })

    await waitForReact(() => {
      const button = buttonState('PR #14 を更新')
      if (button === null || button.disabled)
        throw new Error('Waiting for the published PR action to be enabled')
    })

    expect(readPublishedSlugState()).toEqual({
      button: { label: 'PR #14 を更新', disabled: false },
      slugRow: 'slugsample-entry公開済みのため変えられません',
      destinationChange: null,
    })
  })

  it('uses the published path and date in the correction payload', async () => {
    const { publishedDate } = await renderPublishedDatedArticle()
    await fillTextbox(
      'frontmatter',
      `title: "Edited article"\ndate: ${publishedDate}`,
    )

    await clickButton('PR #14 を更新')
    await waitForReact(() => {
      if (requests.filter(({ method }) => method === 'POST').length !== 1)
        throw new Error('Waiting for the published article update')
    })

    expect(requests.filter(({ method }) => method === 'POST')).toEqual([
      {
        method: 'POST',
        url: '/api/export/sample-site/articles/sample-article',
        body: {
          date: '2031-01-02',
          slug: 'sample-entry',
          content: contentFor(
            '# Sample body',
            `title: "Edited article"\ndate: ${publishedDate}`,
          ),
          sha: 'fictional-old-sha',
        },
      },
    ])
  })

  it('keeps the date editable when the published article has no date', async () => {
    const datedDestination: ExportDestination = {
      ...destination,
      path_template: 'posts/{date}-{slug}.md',
    }
    const publishedPath = 'posts/2031-01-02-sample-entry.md'
    fileResponses.push(
      response(
        fileResponse({
          path: publishedPath,
          content: contentFor(
            'Old body',
            'title: "Sample article"\ndate: 2032-04-09',
          ),
          published: { path: publishedPath, date: null },
        }),
      ),
    )
    renderPublish(
      {},
      {
        article: {
          ...article,
          exportFrontmatter: 'title: {{ title }}\ndate: 2032-04-09',
        },
        destinations: [datedDestination],
      },
    )
    await waitForButton('PR #14 を更新')

    expectState(
      {
        publishedMessage:
          document.querySelector('section[aria-label="PR"]')
            ?.previousElementSibling?.textContent ?? null,
        slugRow: document
          .querySelector('section[aria-label="PR"] dl')
          ?.children.item(2)?.textContent,
        dateNote:
          [...document.querySelectorAll('p')].find((item) =>
            item.textContent.startsWith('date は初回の公開日時'),
          )?.textContent ?? null,
        frontmatter:
          document.querySelector<HTMLTextAreaElement>('textarea')?.value,
      },
      {
        publishedMessage: null,
        slugRow: 'slugsample-entry公開済みのため変えられません',
        dateNote: null,
        frontmatter: 'title: {{ title }}\ndate: 2032-04-09',
      },
    )

    await fillTextbox(
      'frontmatter',
      'title: "Edited article"\ndate: 2034-08-09',
    )
    expect(
      document.querySelector<HTMLTextAreaElement>('textarea')?.value,
    ).toEqual('title: "Edited article"\ndate: 2034-08-09')
  })

  it('keeps the frontmatter editor mounted while retrying a failed initial article read', async () => {
    const mdxDestination: ExportDestination = {
      ...destination,
      format: 'mdx',
    }
    const body = '# Sample body'
    const exportedBody = await exportArticleBody(body, 'mdx').match(
      (body) => body,
      (error) => {
        throw error
      },
    )
    let resolvePreservedBody: ((value: string) => void) | undefined
    bodySpellingDelay.promise = new Promise((resolve) => {
      resolvePreservedBody = resolve
    })
    fileResponses.push(
      response({ error: 'server failed' }, 500),
      response(fileResponse()),
    )
    renderPublish({}, { destinations: [mdxDestination], body })
    await waitForText(
      '[role="alert"]',
      '! 公開先を確認できませんでした。GitHub に接続できません。',
    )
    const editorAfterFailure = document.querySelector('textarea') !== null
    await clickButton('もう一度確認する')
    await waitForReact(() => {
      if (!bodySpellingDelay.started) {
        throw new Error('Waiting for destination spelling comparison')
      }
    })
    const editorWhileComparing = document.querySelector('textarea') !== null
    act(() => {
      resolvePreservedBody?.(exportedBody)
    })
    await waitForButton('PR #14 を更新')

    expectState(
      {
        editorAfterFailure,
        editorWhileComparing,
        editorAfterRetry: document.querySelector('textarea') !== null,
        fileRequests: getFileRequestCount(),
        finalAlert:
          document.querySelector('[role="alert"]')?.textContent ?? null,
      },
      {
        editorAfterFailure: false,
        editorWhileComparing: true,
        editorAfterRetry: true,
        fileRequests: 2,
        finalAlert: null,
      },
    )
  })

  it('uses the generic check error when GitHub cannot be reached', async () => {
    fileResponses.push({ error: new Error('network unavailable') })
    renderPublish()
    await waitForText('[role="alert"]', '! 公開先を確認できませんでした。')

    expectState(
      {
        alert: document.querySelector('[role="alert"]')?.textContent,
        retryButton: buttonState('もう一度確認する'),
        pullNumber:
          document.querySelector('section[aria-label="PR"] > div > span')
            ?.textContent ?? null,
      },
      {
        alert: '! 公開先を確認できませんでした。',
        retryButton: { label: 'もう一度確認する', disabled: false },
        pullNumber: null,
      },
    )
  })

  it('uses the GitHub connection error when a server error has no JSON body', async () => {
    fileResponses.push({ status: 503, body: 'Service unavailable' })
    renderPublish()
    await waitForText(
      '[role="alert"]',
      '! 公開先を確認できませんでした。GitHub に接続できません。',
    )

    expectState(
      {
        alert: document.querySelector('[role="alert"]')?.textContent,
        requestCount: getFileRequestCount(),
      },
      {
        alert: '! 公開先を確認できませんでした。GitHub に接続できません。',
        requestCount: 1,
      },
    )
  })

  it('disables publishing while the slug is invalid', async () => {
    renderPublish({ exportSlug: 'invalid slug' })
    await waitForButton('PR を作成')

    expectState(
      {
        fileRequests: getFileRequestCount(),
        errors: [...document.querySelectorAll('[role="alert"]')].map(
          ({ textContent }) => textContent,
        ),
        publishButton: buttonState('PR を作成'),
      },
      {
        fileRequests: 0,
        errors: [
          '! 英数字と . _ - だけを使えます。先頭は英数字にしてください。',
        ],
        publishButton: { label: 'PR を作成', disabled: true },
      },
    )
  })

  it('shows the disabled publish action when the slug is cleared after a check', async () => {
    fileResponses.push(
      response(fileResponse({ content: contentFor('# Sample body') })),
    )
    renderPublish()
    await waitForButton('内容を見る')
    await clickButton('内容を見る')
    await clickButton('slug を変更')
    await fillTextbox('slug', '')
    await act(async () => userEvent.keyboard('{Enter}'))
    await waitForButton('PR #14 を更新')

    expectState(
      {
        requestCount: getFileRequestCount(),
        publishButton: buttonState('PR #14 を更新'),
        slugError: document.querySelector('[role="alert"]')?.textContent,
      },
      {
        requestCount: 1,
        publishButton: { label: 'PR #14 を更新', disabled: true },
        slugError: '! slug が未設定です。決めると PR を作れます。',
      },
    )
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

    expectState(
      {
        fileRequests: getFileRequestCount(),
        dateError: document.querySelector('[role="alert"]')?.textContent,
        publishButton: buttonState('PR を作成'),
      },
      {
        fileRequests: 0,
        dateError:
          '! date を 2026-11-06 の形にしてください。ファイル名の日付に使います。',
        publishButton: { label: 'PR を作成', disabled: true },
      },
    )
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
    await waitForPreviewPolling()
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
        text.includes('preview と OG 画像は、いま PR に入っている内容です。'),
      )
    await waitForPreviewPolling(0)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000)
    })

    expectState(
      {
        previewRequests: requests.filter(({ url }) =>
          url.includes('/preview?'),
        ),
        previewLinkTarget,
        successCopy,
        totalRequests: requests.length,
      },
      {
        previewRequests: [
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
        ],
        previewLinkTarget: '_blank',
        successCopy: 'preview と OG 画像は、いま PR に入っている内容です。',
        totalRequests: 4,
      },
    )
  })

  it('reloads the same OG image URL when a ready preview is refreshed unchanged', async () => {
    const previewDestination: ExportDestination = {
      ...destination,
      article_url_template: 'https://blog.example.test/posts/{slug}',
    }
    const preview = {
      status: 'ready',
      url: 'https://preview.example.test/sample-entry',
    }
    previewResponses.push(
      response({ preview }),
      response({ preview: { ...preview } }),
    )
    ogpResponses.push(
      ogpResponse('https://blog.example.test/sample.png?size=large'),
      ogpResponse('https://blog.example.test/sample.png?size=large'),
    )
    const imageLoad = dispatchOgpImageEventOnInsert('load', 2)
    renderPublish({}, { destinations: [previewDestination] })
    await waitForButton('PR #14 を更新')
    await waitForReact(() => {
      if (
        requests.filter(({ url }) => url === '/api/ogp').length !== 1 ||
        imageLoad.imageUrls.length !== 1 ||
        document.querySelector('img[alt="記事の OG 画像"]') === null
      ) {
        throw new Error('Waiting for the first OG image request')
      }
    })
    const firstImageUrl = imageLoad.imageUrls[0]
    await clickButton('PR #14 を更新')
    await waitForReact(() => {
      if (
        requests.filter(({ url }) => url === '/api/ogp').length !== 2 ||
        imageLoad.imageUrls.length !== 2 ||
        document.querySelector('img[alt="記事の OG 画像"]') === null
      ) {
        throw new Error('Waiting for the refreshed OG image request')
      }
    })
    const secondImageUrl = imageLoad.imageUrls[1]

    expectState(
      {
        requests: requests
          .filter(({ url }) => url === '/api/ogp')
          .map(({ method, body }) => ({ method, body })),
        imageRefresh: summarizePreviewImageRefresh(
          firstImageUrl,
          secondImageUrl,
        ),
      },
      {
        requests: [
          {
            method: 'POST',
            body: { url: 'https://preview.example.test/sample-entry' },
          },
          {
            method: 'POST',
            body: { url: 'https://preview.example.test/sample-entry' },
          },
        ],
        imageRefresh: {
          firstImageUrl: 'https://preview.example.test/sample.png?size=large',
          secondImageUrl: 'https://preview.example.test/sample.png?size=large',
          refreshIdsDiffer: true,
        },
      },
    )
  })

  it('shows the preview-origin image after its request succeeds', async () => {
    const previewDestination: ExportDestination = {
      ...destination,
      article_url_template: 'https://blog.example.test/posts/{slug}',
    }
    previewResponses.push(
      response({
        preview: {
          status: 'ready',
          url: 'https://preview.example.test/sample-entry',
        },
      }),
    )
    ogpResponses.push(
      ogpResponse('https://blog.example.test/images/sample.png?size=large'),
    )
    const imageLoad = dispatchOgpImageEventOnInsert('load')
    renderPublish({}, { destinations: [previewDestination] })
    await waitForReact(() => {
      if (
        imageLoad.imageUrls.length !== 1 ||
        document.querySelector('img[alt="記事の OG 画像"]') === null
      ) {
        throw new Error('Waiting for the displayed OG image')
      }
    })

    expectState(
      {
        imageSrc: withoutPreviewOgpRequest(
          document.querySelector<HTMLImageElement>('img[alt="記事の OG 画像"]')
            ?.src,
        ),
        imageLinkHref: withoutPreviewOgpRequest(
          document.querySelector<HTMLAnchorElement>(
            'a[aria-label="OG 画像を原寸で開く"]',
          )?.href,
        ),
      },
      {
        imageSrc: 'https://preview.example.test/images/sample.png?size=large',
        imageLinkHref:
          'https://preview.example.test/images/sample.png?size=large',
      },
    )
  })

  it('shows the no-image notice without affecting publish controls', async () => {
    const previewDestination: ExportDestination = {
      ...destination,
      article_url_template: 'https://blog.example.test/posts/{slug}',
    }
    previewResponses.push(
      response({
        preview: {
          status: 'ready',
          url: 'https://preview.example.test/sample-entry',
        },
      }),
    )
    ogpResponses.push(ogpResponse(null))
    renderPublish({}, { destinations: [previewDestination] })
    await waitForButton('PR #14 を更新')
    await waitForReact(() => {
      if (
        ![...document.querySelectorAll('p')].some(
          ({ textContent }) =>
            textContent === 'この記事には OG 画像がありません。',
        )
      ) {
        throw new Error('Waiting for the no-image notice')
      }
    })

    expectState(
      {
        ogpHeading: [...document.querySelectorAll('span')]
          .map(({ textContent }) => textContent)
          .includes('OG 画像'),
        notice:
          [...document.querySelectorAll('p')]
            .map(({ textContent }) => textContent)
            .find((text) => text === 'この記事には OG 画像がありません。') ??
          null,
        publishButton: buttonState('PR #14 を更新'),
        alert: document.querySelector('[role="alert"]')?.textContent ?? null,
      },
      {
        ogpHeading: false,
        notice: 'この記事には OG 画像がありません。',
        publishButton: { label: 'PR #14 を更新', disabled: false },
        alert: null,
      },
    )
  })

  it('keeps publishing available while the preview is building', async () => {
    const previewDestination: ExportDestination = {
      ...destination,
      article_url_template: 'https://blog.example.test/posts/{slug}',
    }
    previewResponses.push(
      response({ preview: { status: 'building' } }),
      response({ preview: { status: 'building' } }),
    )
    renderPublish({}, { destinations: [previewDestination] })
    await waitForText(
      '.article-publish-ogp-image-state',
      'preview ができると表示します。',
    )
    await waitForButton('PR #14 を更新')
    const publishButtonBeforeClick = buttonState('PR #14 を更新')
    await clickButton('PR #14 を更新')

    expectState(
      {
        publishButtonBeforeClick,
        publishRequests: getPublishRequestCount(),
      },
      {
        publishButtonBeforeClick: {
          label: 'PR #14 を更新',
          disabled: false,
        },
        publishRequests: 1,
      },
    )
  })

  it('keeps publishing available when the preview fails and hides the OG image section', async () => {
    const previewDestination: ExportDestination = {
      ...destination,
      article_url_template: 'https://blog.example.test/posts/{slug}',
    }
    const failedPreview = { status: 'failed', log_url: null } as const
    previewResponses.push(
      response({ preview: failedPreview }),
      response({ preview: failedPreview }),
    )
    renderPublish({}, { destinations: [previewDestination] })
    await waitForText('[role="status"]', '! preview を作れませんでした。')
    await waitForButton('PR #14 を更新')
    const publishButtonBeforeClick = buttonState('PR #14 を更新')
    const hasOgpHeading = [...document.querySelectorAll('span')].some(
      ({ textContent }) => textContent === 'OG 画像',
    )
    await clickButton('PR #14 を更新')

    expectState(
      {
        publishButtonBeforeClick,
        hasOgpHeading,
        publishRequests: getPublishRequestCount(),
      },
      {
        publishButtonBeforeClick: {
          label: 'PR #14 を更新',
          disabled: false,
        },
        hasOgpHeading: false,
        publishRequests: 1,
      },
    )
  })

  it('keeps publishing available while the OG API is unavailable', async () => {
    const previewDestination: ExportDestination = {
      ...destination,
      article_url_template: 'https://blog.example.test/posts/{slug}',
    }
    const readyPreview = {
      status: 'ready',
      url: 'https://preview.example.test/sample-entry',
    }
    previewResponses.push(
      response({ preview: readyPreview }),
      response({ preview: { ...readyPreview } }),
    )
    ogpResponses.push(ogpResponse(null, false))
    renderPublish({}, { destinations: [previewDestination] })
    await waitForButton('もう一度読み込む')
    await waitForButton('PR #14 を更新')
    const publishButtonBeforeClick = buttonState('PR #14 を更新')
    const retryButtonBeforeClick = buttonState('もう一度読み込む')
    await clickButton('PR #14 を更新')

    expectState(
      {
        publishButtonBeforeClick,
        retryButtonBeforeClick,
        publishRequests: getPublishRequestCount(),
      },
      {
        publishButtonBeforeClick: {
          label: 'PR #14 を更新',
          disabled: false,
        },
        retryButtonBeforeClick: {
          label: 'もう一度読み込む',
          disabled: false,
        },
        publishRequests: 1,
      },
    )
  })

  it('keeps publishing available after the OG image fails to load', async () => {
    const previewDestination: ExportDestination = {
      ...destination,
      article_url_template: 'https://blog.example.test/posts/{slug}',
    }
    const readyPreview = {
      status: 'ready',
      url: 'https://preview.example.test/sample-entry',
    }
    previewResponses.push(
      response({ preview: readyPreview }),
      response({ preview: { ...readyPreview } }),
    )
    ogpResponses.push(
      ogpResponse('https://blog.example.test/images/sample.png'),
    )
    dispatchOgpImageEventOnInsert('error')
    renderPublish({}, { destinations: [previewDestination] })
    await waitForButton('もう一度読み込む')
    await waitForButton('PR #14 を更新')
    const publishButtonBeforeClick = buttonState('PR #14 を更新')
    const retryButtonBeforeClick = buttonState('もう一度読み込む')
    await clickButton('PR #14 を更新')

    expectState(
      {
        publishButtonBeforeClick,
        retryButtonBeforeClick,
        publishRequests: getPublishRequestCount(),
      },
      {
        publishButtonBeforeClick: {
          label: 'PR #14 を更新',
          disabled: false,
        },
        retryButtonBeforeClick: {
          label: 'もう一度読み込む',
          disabled: false,
        },
        publishRequests: 1,
      },
    )
  })

  it('allows retry after an OG API failure and keeps other publish actions available', async () => {
    const previewDestination: ExportDestination = {
      ...destination,
      article_url_template: 'https://blog.example.test/posts/{slug}',
    }
    previewResponses.push(
      response({
        preview: {
          status: 'ready',
          url: 'https://preview.example.test/sample-entry',
        },
      }),
    )
    ogpResponses.push(ogpResponse(null, false), ogpResponse(null))
    renderPublish({}, { destinations: [previewDestination] })
    await waitForButton('もう一度読み込む')
    await clickButton('もう一度読み込む')
    await waitForReact(() => {
      if (requests.filter(({ url }) => url === '/api/ogp').length !== 2) {
        throw new Error('Waiting for the OG image retry')
      }
    })
    await waitForButton('PR #14 を更新')

    expectState(
      {
        ogpRequests: requests.filter(({ url }) => url === '/api/ogp').length,
        publishButton: buttonState('PR #14 を更新'),
        retryButton: buttonState('もう一度読み込む'),
        missingNotice:
          [...document.querySelectorAll('p')]
            .map(({ textContent }) => textContent)
            .find((text) => text === 'この記事には OG 画像がありません。') ??
          null,
        pageAlert:
          document.querySelector('[role="alert"]')?.textContent ?? null,
      },
      {
        ogpRequests: 2,
        publishButton: { label: 'PR #14 を更新', disabled: false },
        retryButton: null,
        missingNotice: 'この記事には OG 画像がありません。',
        pageAlert: null,
      },
    )
  })

  it('ignores a stale OG response after switching to another article', async () => {
    const previewDestination: ExportDestination = {
      ...destination,
      article_url_template: 'https://blog.example.test/posts/{slug}',
    }
    let resolveStaleOgp: ((response: Response) => void) | undefined
    pendingOgpResponse = new Promise<Response>((resolve) => {
      resolveStaleOgp = resolve
    })
    previewResponses.push(
      response({
        preview: {
          status: 'ready',
          url: 'https://preview.example.test/first',
        },
      }),
      response({
        preview: {
          status: 'ready',
          url: 'https://preview.example.test/second',
        },
      }),
    )
    ogpResponses.push(ogpResponse('https://assets.example.test/current.png'))
    dispatchOgpImageEventOnInsert('error')
    renderPublish({}, { destinations: [previewDestination] })
    await waitForReact(() => {
      if (requests.filter(({ url }) => url === '/api/ogp').length !== 1) {
        throw new Error('Waiting for the stale OG request')
      }
    })
    act(() => {
      setArticleState?.({ ...article, id: 'another-article' })
    })
    await waitForReact(() => {
      if (requests.filter(({ url }) => url === '/api/ogp').length !== 2) {
        throw new Error('Waiting for the current OG request')
      }
    })
    await waitForButton('もう一度読み込む')
    await act(async () => {
      resolveStaleOgp?.(
        Response.json({
          available: true,
          description: null,
          final_url: 'https://preview.example.test/first',
          image: 'https://assets.example.test/stale.png',
          title: null,
        }),
      )
      await Promise.resolve()
    })

    expectState(
      {
        retryButton: buttonState('もう一度読み込む'),
        ogpRequests: requests.filter(({ url }) => url === '/api/ogp').length,
      },
      {
        retryButton: { label: 'もう一度読み込む', disabled: false },
        ogpRequests: 2,
      },
    )
  })

  it('stops polling after the publishing screen closes during a preview build', async () => {
    const previewDestination: ExportDestination = {
      ...destination,
      article_url_template: 'https://blog.example.test/posts/{slug}',
    }
    previewResponses.push(response({ preview: { status: 'building' } }))
    renderPublish({}, { destinations: [previewDestination] })
    await waitForButton('◐ preview を作成中')
    await waitForPreviewPolling()
    act(() => root?.unmount())
    root = undefined
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000)
    })

    expectState(
      {
        previewRequests: requests.filter(({ url }) =>
          url.includes('/preview?'),
        ),
        totalRequests: requests.length,
      },
      {
        previewRequests: [
          {
            method: 'GET',
            url: '/api/export/sample-site/articles/sample-article/preview?slug=sample-entry',
            body: null,
          },
        ],
        totalRequests: 2,
      },
    )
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

    expectState(
      {
        previewRequests: requests.filter(({ url }) =>
          url.includes('/preview?'),
        ),
        previewControls: [...document.querySelectorAll('button, a, p')]
          .map(({ textContent }) => textContent)
          .filter((text) => text.includes('preview')),
      },
      {
        previewRequests: [
          {
            method: 'GET',
            url: '/api/export/sample-site/articles/sample-article/preview?slug=sample-entry',
            body: null,
          },
        ],
        previewControls: [],
      },
    )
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
    await waitForPreviewPolling()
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

    expectState(
      {
        previewRequests: requests.filter(({ url }) =>
          url.includes('/preview?'),
        ),
        buildingButton: buttonState('◐ preview を作成中'),
        alert: document.querySelector('[role="alert"]')?.textContent ?? null,
      },
      {
        previewRequests: [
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
        ],
        buildingButton: { label: '◐ preview を作成中', disabled: true },
        alert: null,
      },
    )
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

    expectState(
      {
        message: document.querySelector('section[aria-label="PR"] p')
          ?.textContent,
        pullsReads: readPulls.mock.calls,
        statusMark: document.querySelector(
          'section[aria-label="PR"] > div > span',
        )?.textContent,
      },
      {
        message: 'PR #14 をマージしました。',
        pullsReads: [],
        statusMark: '✓',
      },
    )
  })

  it('creates a new pull request when the published pull request is merged', async () => {
    fileResponses.push(response(fileResponse({ pull_request: mergedPull })))
    renderPublish()
    await waitForButton('PR を作成')

    expectState(
      {
        createButton: buttonState('PR を作成'),
        updateButton: buttonState('PR #14 を更新'),
      },
      {
        createButton: { label: 'PR を作成', disabled: false },
        updateButton: null,
      },
    )
  })

  it('starts production publication with the local offset, path-free slug, and current file SHA', async () => {
    const datedDestination: ExportDestination = {
      ...destination,
      path_template: 'posts/{date}-{slug}.md',
      article_url_template: 'https://blog.example.test/posts/{date}-{slug}',
    }
    const datedSlugArticle = {
      ...article,
      exportSlug: '2032-04-09-sample-entry',
    }
    fileResponses.push(
      response(
        fileResponse({
          path: 'posts/2032-04-09-sample-entry.md',
          content: contentFor('# Sample body'),
          sha: 'fictional-current-sha',
        }),
      ),
    )
    postResponses.push({ status: 202, body: '' })
    const view = renderPublish(
      {},
      { article: datedSlugArticle, destinations: [datedDestination] },
    )
    await waitForButton('本番公開する')
    await clickButton('本番公開する')
    await waitForReact(() => {
      if (
        requests.filter(({ url }) => url.endsWith('/publication')).length !== 1
      ) {
        throw new Error('Waiting for publication request')
      }
    })
    view.updateBody('# Draft changed during publication')
    await waitForReact(() => {
      if (buttonState('PR #14 を更新') === null) {
        throw new Error('Waiting for the updated pull request action')
      }
    })

    expectState(
      {
        heading: document.querySelector('section[aria-label="本番公開"] h2')
          ?.textContent,
        publicationRequests: requests
          .filter(({ url }) => url.endsWith('/publication'))
          .map(({ method, url, body }) => ({ method, url, body })),
        publishButton: buttonState('本番公開する'),
        updateButton: buttonState('PR #14 を更新'),
        stages:
          document.querySelector('section[aria-label="本番公開"] ol')
            ?.textContent ?? null,
        details: [
          ...document.querySelectorAll('section[aria-label="本番公開"] dt'),
        ].map((label) => [
          label.textContent,
          label.nextElementSibling?.textContent,
        ]),
        urlLink:
          document.querySelector('section[aria-label="本番公開"] dd a')
            ?.textContent ?? null,
      },
      {
        heading: '本番公開',
        publicationRequests: [
          {
            method: 'POST',
            url: '/api/export/sample-site/articles/sample-article/publication',
            body: {
              slug: 'sample-entry',
              published_at: publicationDateTime(new Date()),
              sha: 'fictional-current-sha',
            },
          },
        ],
        publishButton: { label: '本番公開する', disabled: true },
        updateButton: { label: 'PR #14 を更新', disabled: true },
        stages: null,
        details: [
          ['公開日時', 'ボタンを押した時刻'],
          ['URL', 'https://blog.example.test/posts/2026-01-15-sample-entry'],
          ['ファイル名', 'posts/2026-01-15-sample-entry.md'],
        ],
        urlLink: null,
      },
    )
  })

  it('shows an article-changed failure after a 409 refresh detects different pull request content', async () => {
    fileResponses.push(
      response(fileResponse({ content: contentFor('# Sample body') })),
      response(fileResponse({ content: contentFor('# Changed elsewhere') })),
    )
    postResponses.push(response({ error: 'file changed' }, 409))
    renderPublish()
    await waitForButton('本番公開する')
    await clickButton('本番公開する')
    await waitForReact(() => {
      if (
        document.querySelector('[role="alert"]')?.textContent !==
        '! 公開の途中で PR の記事が変わったため、公開を止めました。'
      ) {
        throw new Error('Waiting for the changed pull request message')
      }
    })

    expect(readArticleChangedPublicationState()).toEqual({
      articleChanged:
        '! 公開の途中で PR の記事が変わったため、公開を止めました。',
      box: 'PR は残っています。',
      instruction: '取り込むか、PR を更新してから、もう一度公開してください。',
      publishButton: null,
      retryButton: null,
      postCount: 1,
    })
  })

  it.each([
    ['server error', response({ error: 'server failed' }, 500)],
    ['connection failure', { error: new Error('network disconnected') }],
  ])('allows retry after a publication %s', async (_name, postResponse) => {
    fileResponses.push(
      response(fileResponse({ content: contentFor('# Sample body') })),
    )
    postResponses.push(postResponse)
    renderPublish()
    await waitForButton('本番公開する')
    await clickButton('本番公開する')
    await waitForButton('もう一度公開する')

    expect(readPublicationRetryState()).toEqual({
      retry: { label: 'もう一度公開する', disabled: false },
      message: '! GitHub に接続できませんでした。',
      publicationPosts: 1,
    })
  })

  it('keeps the connection failure visible while a publication retry is pending', async () => {
    fileResponses.push(
      response(fileResponse({ content: contentFor('# Sample body') })),
    )
    postResponses.push(response({ error: 'server failed' }, 500))
    renderPublish()
    await waitForButton('本番公開する')
    await clickButton('本番公開する')
    await waitForButton('もう一度公開する')

    let resolvePublicationResponse: ((response: Response) => void) | undefined
    pendingPublicationResponse = new Promise<Response>((resolve) => {
      resolvePublicationResponse = resolve
    })
    await clickButton('もう一度公開する')
    await waitForReact(() => {
      if (
        requests.filter(({ url }) => url.endsWith('/publication')).length !== 2
      ) {
        throw new Error('Waiting for the retry publication request')
      }
    })

    expectState(
      {
        paragraphs: [
          ...document.querySelectorAll('section[aria-label="本番公開"] p'),
        ].map(({ textContent }) => textContent),
        retry: buttonState('もう一度公開する'),
        publish: buttonState('本番公開する'),
        publicationPosts: requests.filter(({ url }) =>
          url.endsWith('/publication'),
        ).length,
      },
      {
        paragraphs: [
          '! GitHub に接続できませんでした。',
          '公開は止まり、PR は残っています。そのままもう一度公開できます。',
        ],
        retry: { label: 'もう一度公開する', disabled: true },
        publish: null,
        publicationPosts: 2,
      },
    )

    act(() => {
      resolvePublicationResponse?.(new Response(null, { status: 202 }))
    })
  })

  it.each([
    {
      name: 'an existing article path',
      error: 'The requested article path already contains another file',
      expected: {
        step: '2',
        heading: '本番公開',
        paragraphs: [
          '! 同じ日付と slug の記事が、公開先にすでにあります。',
          '公開は始まっていません。PR は残っています。',
          'slug を変えて PR を更新してから、もう一度公開してください。',
        ],
        details: [],
        buttons: [],
        publish: null,
        retry: null,
        files: 2,
      },
    },
    {
      name: 'an invalid publication request',
      error: 'Invalid publication slug, date, article file, or frontmatter',
      expected: {
        step: '2',
        heading: '本番公開',
        paragraphs: [
          '! 記事の slug か YAML に、使えない内容があります。',
          '公開は始まっていません。PR は残っています。',
          'Invalid publication slug, date, article file, or frontmatter',
          'slug か YAML を直して PR を更新してから、もう一度公開してください。',
        ],
        details: [],
        buttons: [],
        publish: null,
        retry: null,
        files: 2,
      },
    },
  ])(
    'shows the designed rejection state for $name',
    async ({ error, expected }) => {
      fileResponses.push(
        response(fileResponse({ content: contentFor('# Sample body') })),
        response(fileResponse({ content: contentFor('# Sample body') })),
      )
      postResponses.push(response({ error }, 400))
      renderPublish()
      await waitForButton('本番公開する')
      await clickButton('本番公開する')
      await waitForReact(() => {
        if (buttonElement('本番公開する') !== undefined) {
          throw new Error('Waiting for the publication rejection')
        }
      })

      expect(readRejectedPublicationState()).toEqual(expected)
    },
  )

  it('keeps the rejection while local body and slug edits are not in the pull request', async () => {
    fileResponses.push(
      response(fileResponse({ content: contentFor('# Sample body') })),
      response(fileResponse({ content: contentFor('# Sample body') })),
    )
    postResponses.push(
      response(
        {
          error: 'Invalid publication slug, date, article file, or frontmatter',
        },
        400,
      ),
    )
    const rendered = renderPublish()
    await waitForButton('本番公開する')
    await clickButton('本番公開する')
    await waitForReact(() => {
      if (document.querySelector('[role="alert"]') === null) {
        throw new Error('Waiting for the publication rejection')
      }
    })

    let resolveLocalRefresh: ((response: Response) => void) | undefined
    pendingFileResponse = new Promise<Response>((resolve) => {
      resolveLocalRefresh = resolve
    })
    rendered.updateBody('# Updated local body')
    rendered.updateArticle({ ...article, exportSlug: 'updated-entry' })
    await waitForText(
      'section[aria-label="PR"] p[role="status"]',
      '公開先と本文を比べています…',
    )
    act(() => {
      resolveLocalRefresh?.(
        Response.json(fileResponse({ content: contentFor('# Sample body') })),
      )
    })
    await waitForReact(() => {
      if (
        document.querySelector('section[aria-label="PR"] p[role="status"]') !==
          null ||
        document.querySelector('[role="alert"]')?.textContent !==
          '! 記事の slug か YAML に、使えない内容があります。'
      ) {
        throw new Error('Waiting for the local-edit refresh')
      }
    })

    expect(readRejectedPublicationState()).toEqual({
      step: '2',
      heading: '本番公開',
      paragraphs: [
        '! 記事の slug か YAML に、使えない内容があります。',
        '公開は始まっていません。PR は残っています。',
        'Invalid publication slug, date, article file, or frontmatter',
        'slug か YAML を直して PR を更新してから、もう一度公開してください。',
      ],
      details: [],
      buttons: [],
      publish: null,
      retry: null,
      files: 3,
    })
  })

  it.each([
    {
      name: 'the path alone changes after the pull request update',
      slug: 'updated-entry',
      body: '# Sample body',
      refreshOnLocalEdit: true,
      refreshedFile: fileResponse({
        content: contentFor('# Sample body'),
        path: 'posts/updated-entry.md',
      }),
    },
    {
      name: 'only the blob SHA changes after the pull request update',
      slug: 'sample-entry',
      body: '# Updated local body',
      refreshOnLocalEdit: false,
      refreshedFile: fileResponse({
        content: contentFor('# Updated local body'),
        sha: 'fictional-updated-sha',
      }),
    },
  ])(
    'clears the rejection when $name',
    async ({ body, refreshOnLocalEdit, refreshedFile, slug }) => {
      const unchangedFile = fileResponse({
        content: contentFor('# Sample body'),
      })
      fileResponses.push(
        response(unchangedFile),
        response(unchangedFile),
        ...(refreshOnLocalEdit ? [response(unchangedFile)] : []),
        response(refreshedFile),
      )
      postResponses.push(
        response(
          {
            error:
              'Invalid publication slug, date, article file, or frontmatter',
          },
          400,
        ),
      )
      const rendered = renderPublish()
      await waitForButton('本番公開する')
      await clickButton('本番公開する')
      await waitForReact(() => {
        if (document.querySelector('[role="alert"]') === null) {
          throw new Error('Waiting for the publication rejection')
        }
      })

      if (slug !== 'sample-entry') {
        rendered.updateArticle({ ...article, exportSlug: slug })
      }
      if (body !== '# Sample body') rendered.updateBody(body)
      if (refreshOnLocalEdit) {
        await waitForReact(() => {
          if (
            getFileRequestCount() !== 3 ||
            document.querySelector('[role="alert"]') === null
          ) {
            throw new Error('Waiting for the unchanged pull request response')
          }
        })
      }
      await waitForButton('PR #14 を更新')
      await clickButton('PR #14 を更新')
      await waitForButton('本番公開する')

      expect(readPublicationAvailabilityState()).toEqual({
        rejection: null,
        publish: { label: '本番公開する', disabled: false },
        update: null,
        files: refreshOnLocalEdit ? 4 : 3,
      })
    },
  )

  it('shows the rejection when refreshing the file after a 400 fails', async () => {
    fileResponses.push(
      response(fileResponse({ content: contentFor('# Sample body') })),
      response({ error: 'file unavailable' }, 500),
    )
    postResponses.push(
      response(
        {
          error: 'Invalid publication slug, date, article file, or frontmatter',
        },
        400,
      ),
    )
    renderPublish()
    await waitForButton('本番公開する')
    await clickButton('本番公開する')
    await waitForReact(() => {
      if (
        document.querySelector('section[aria-label="本番公開"] [role="alert"]')
          ?.textContent !== '! 記事の slug か YAML に、使えない内容があります。'
      ) {
        throw new Error('Waiting for the publication rejection')
      }
    })

    expect(readRejectedPublicationState()).toEqual({
      step: '2',
      heading: '本番公開',
      paragraphs: [
        '! 記事の slug か YAML に、使えない内容があります。',
        '公開は始まっていません。PR は残っています。',
        'Invalid publication slug, date, article file, or frontmatter',
        'slug か YAML を直して PR を更新してから、もう一度公開してください。',
      ],
      details: [],
      buttons: [],
      publish: null,
      retry: null,
      files: 2,
    })
  })

  it('does not show the rejection when the open pull request disappears during refresh', async () => {
    fileResponses.push(
      response(fileResponse({ content: contentFor('# Sample body') })),
      response(fileResponse({ pull_request: null })),
    )
    postResponses.push(response({ error: 'request rejected' }, 400))
    renderPublish()
    await waitForButton('本番公開する')
    await clickButton('本番公開する')
    await waitForReact(() => {
      if (
        document.querySelector('[role="alert"]') !== null ||
        buttonState('本番公開する') !== null
      ) {
        throw new Error('Waiting for the missing pull request state')
      }
    })

    expect(readPublicationActionsState()).toEqual({
      rejection: null,
      publish: null,
      retry: null,
    })
  })

  it('restores an earlier publication failure after a rejected retry and pull request update', async () => {
    const failedPublication = publicationState({
      status: 'failed',
      failure: {
        kind: 'timeout',
        details: '',
        paths: [],
        checks: [],
      },
    })
    fileResponses.push(
      response(fileResponse({ content: contentFor('# Sample body') })),
      response(fileResponse({ content: contentFor('# Sample body') })),
      response(fileResponse({ content: contentFor('# Sample body') })),
      response(
        fileResponse({
          content: contentFor('# Sample body'),
          path: 'posts/updated-entry.md',
        }),
      ),
    )
    postResponses.push(
      response(
        { error: 'The requested article path already contains another file' },
        400,
      ),
    )
    const rendered = renderPublish({ publication: failedPublication })
    await waitForButton('もう一度公開する')
    await clickButton('もう一度公開する')
    await waitForReact(() => {
      if (
        document.querySelector('[role="alert"]')?.textContent !==
        '! 同じ日付と slug の記事が、公開先にすでにあります。'
      ) {
        throw new Error('Waiting for the rejection to replace the failure')
      }
    })

    expect(readRejectedPublicationState()).toEqual({
      step: '2',
      heading: '本番公開',
      paragraphs: [
        '! 同じ日付と slug の記事が、公開先にすでにあります。',
        '公開は始まっていません。PR は残っています。',
        'slug を変えて PR を更新してから、もう一度公開してください。',
      ],
      details: [],
      buttons: [],
      publish: null,
      retry: null,
      files: 2,
    })

    rendered.updateArticle({
      ...article,
      exportSlug: 'updated-entry',
      publication: failedPublication,
    })
    await waitForButton('PR #14 を更新')
    await clickButton('PR #14 を更新')
    await waitForButton('もう一度公開する')

    expectState(readPublicationRetryState(), {
      retry: { label: 'もう一度公開する', disabled: false },
      message: '! CI が 60 分以内に終わりませんでした。',
      publicationPosts: 1,
    })
  })

  it('does not restore the rejection when another device publication fails', async () => {
    fileResponses.push(
      response(fileResponse({ content: contentFor('# Sample body') })),
      response(fileResponse({ content: contentFor('# Sample body') })),
      response(fileResponse({ content: contentFor('# Sample body') })),
    )
    postResponses.push(response({ error: 'request rejected' }, 400))
    const rendered = renderPublish()
    await waitForButton('本番公開する')
    await clickButton('本番公開する')
    await waitForReact(() => {
      if (document.querySelector('[role="alert"]') === null) {
        throw new Error('Waiting for the publication rejection')
      }
    })

    rendered.updateArticle({ ...article, publication: publicationState() })
    await waitForText('section[aria-label="本番公開"] h2', '本番公開しています')

    rendered.updateArticle({
      ...article,
      publication: publicationState({
        status: 'failed',
        failure: {
          kind: 'timeout',
          details: '',
          paths: [],
          checks: [],
        },
      }),
    })
    await waitForText(
      'section[aria-label="本番公開"] [role="alert"]',
      '! CI が 60 分以内に終わりませんでした。',
    )
    await waitForButton('もう一度公開する')

    expectState(readPublicationRetryState(), {
      message: '! CI が 60 分以内に終わりませんでした。',
      retry: { label: 'もう一度公開する', disabled: false },
      publicationPosts: 1,
    })
  })

  it('shows article-changed when the file cannot be reloaded after a 409', async () => {
    fileResponses.push(
      response(fileResponse({ content: contentFor('# Sample body') })),
      response({ error: 'file unavailable' }, 500),
    )
    postResponses.push(response({ error: 'file changed' }, 409))
    renderPublish()
    await waitForButton('本番公開する')
    await clickButton('本番公開する')
    await waitForText(
      'section[aria-label="本番公開"] [role="alert"]',
      '! 公開の途中で PR の記事が変わったため、公開を止めました。',
    )

    expectState(
      {
        fileRequests: getFileRequestCount(),
        failure: document.querySelector(
          'section[aria-label="本番公開"] [role="alert"]',
        )?.textContent,
        instruction: [
          ...document.querySelectorAll('section[aria-label="本番公開"] p'),
        ].find(
          ({ textContent }) =>
            textContent === 'PR を更新してから、もう一度公開してください。',
        )?.textContent,
        publishButton: buttonState('本番公開する'),
        retryButton: buttonState('もう一度公開する'),
      },
      {
        fileRequests: 2,
        failure: '! 公開の途中で PR の記事が変わったため、公開を止めました。',
        instruction: 'PR を更新してから、もう一度公開してください。',
        publishButton: null,
        retryButton: null,
      },
    )
  })

  it.each([
    {
      name: 'a missing pull for an unpublished article',
      pull: null,
      published: null,
      body: '# Sample body',
      failure: '! PR が閉じられています。',
      publishButton: null,
    },
    {
      name: 'the original pull reopened',
      pull: openPull,
      published: null,
      body: '# Sample body',
      failure: null,
      publishButton: { label: '本番公開する', disabled: false },
    },
    {
      name: 'the original pull merged manually',
      pull: mergedPull,
      published: {
        path: 'posts/2032-04-09-sample-entry.md',
        date: '2032-04-09T05:16:00+09:00',
      },
      body: '# Sample body',
      failure: null,
      publishButton: null,
    },
    {
      name: 'a different pull merged before the correction was closed',
      pull: { ...mergedPull, number: 13 },
      published: {
        path: 'posts/2032-04-09-sample-entry.md',
        date: '2032-04-09T05:16:00+09:00',
      },
      body: '# Previous article',
      failure: '! PR が閉じられています。',
      publishButton: null,
    },
  ])(
    'handles the pull-closed failure for $name',
    async ({ body, failure, pull, publishButton, published }) => {
      fileResponses.push(
        response(
          fileResponse({
            content: contentFor(body),
            pull_request: pull,
            published,
          }),
        ),
      )
      renderPublish(
        {},
        {
          article: {
            ...article,
            publication: publicationState({
              is_update: published !== null,
              date_to_apply: published?.date ?? '2032-04-09T05:16:00+09:00',
              status: 'failed',
              failure: {
                kind: 'pull_closed',
                details: '',
                paths: [],
                checks: [],
              },
            }),
          },
        },
      )
      await waitForText('section[aria-label="本番公開"] h2', '本番公開')
      if (failure !== null) {
        await waitForText(
          'section[aria-label="本番公開"] [role="alert"]',
          '! PR が閉じられています。',
        )
      }
      if (publishButton !== null) {
        await waitForButton(publishButton.label)
      }

      expectState(
        {
          failure:
            document.querySelector(
              'section[aria-label="本番公開"] [role="alert"]',
            )?.textContent ?? null,
          publishButton: buttonState('本番公開する'),
          retryButton: buttonState('もう一度公開する'),
        },
        {
          failure,
          publishButton,
          retryButton: null,
        },
      )
    },
  )

  it('hides an article-changed failure after its pull is manually merged and the article is edited', async () => {
    fileResponses.push(
      response(
        fileResponse({
          content: contentFor('# Previously published article'),
          pull_request: mergedPull,
          published: {
            path: 'posts/2032-04-09-sample-entry.md',
            date: '2032-04-09T05:16:00+09:00',
          },
        }),
      ),
    )
    renderPublish(
      {},
      {
        article: {
          ...article,
          publication: publicationState({
            is_update: true,
            date_to_apply: '2032-04-09T05:16:00+09:00',
            status: 'failed',
            failure: {
              kind: 'article_changed',
              details: '',
              paths: [],
              checks: [],
            },
          }),
        },
      },
    )
    await waitForText('section[aria-label="本番公開"] h2', '本番公開')

    expectState(
      {
        alert:
          document.querySelector(
            'section[aria-label="本番公開"] [role="alert"]',
          )?.textContent ?? null,
        boxCopy: [
          ...document.querySelectorAll('section[aria-label="本番公開"] p'),
        ]
          .map(({ textContent }) => textContent)
          .filter((text) => text === 'PR は残っています。'),
      },
      { alert: null, boxCopy: [] },
    )
  })

  it.each([
    ['a different destination', { destination_id: 'alternate-site' }],
    ['a different pull request', { pull_number: 13 }],
  ])('hides a publication failure for %s', async (_name, overrides) => {
    fileResponses.push(
      response(fileResponse({ content: contentFor('# Sample body') })),
    )
    renderPublish(
      {},
      {
        article: {
          ...article,
          publication: publicationState({
            ...overrides,
            status: 'failed',
            failure: {
              kind: 'check_failure',
              details: '',
              paths: [],
              checks: [{ name: 'lint', url: 'https://ci.example.test/run/14' }],
            },
          }),
        },
      },
    )
    await waitForButton('本番公開する')

    expectState(
      {
        failure:
          document.querySelector(
            'section[aria-label="本番公開"] [role="alert"]',
          )?.textContent ?? null,
        publishButton: buttonState('本番公開する'),
        retryButton: buttonState('もう一度公開する'),
      },
      {
        failure: null,
        publishButton: { label: '本番公開する', disabled: false },
        retryButton: null,
      },
    )
  })

  it('shows synchronized publication progress after a 423 without another request', async () => {
    fileResponses.push(
      response(fileResponse({ content: contentFor('# Sample body') })),
    )
    postResponses.push(response({ error: 'already running' }, 423))
    const view = renderPublish()
    await waitForButton('本番公開する')
    await clickButton('本番公開する')
    await waitForReact(() => {
      if (
        requests.filter(({ url }) => url.endsWith('/publication')).length !== 1
      ) {
        throw new Error('Waiting for the publication lock response')
      }
    })
    view.updateArticle({
      ...article,
      publication: {
        destination_id: 'sample-site',
        pull_number: 14,
        pull_url: openPull.url,
        slug: 'sample-entry',
        date_to_apply: '2026-01-15T09:05:00+00:00',
        path: 'posts/sample-entry.md',
        article_paths: ['posts/sample-entry.md'],
        is_update: false,
        source_sha: 'fictional-source-sha',
        desired_content_sha256: 'fictional-content-sha256',
        started_at: 1_965_000_000_000,
        confirmed_commit: null,
        status: 'running',
        stage: 'reflection',
        checks_done: 0,
        checks_total: 0,
        waiting_for_generated_commits: false,
        failure: null,
      },
    })
    await waitForText('section[aria-label="本番公開"] h2', '本番公開しています')

    expect(readRunningPublicationState()).toEqual({
      prMark: '✓',
      publish: null,
      progress:
        '2本番公開しています◐公開日時とファイル名を PR に反映○CI の完了待ち○マージ公開日時2026-01-15 09:05 (+00:00)ファイル名posts/sample-entry.md画面を閉じても続きます。本文はそのまま書けますが、公開されるのは PR に入っている内容です。',
      posts: 1,
    })
  })

  it('hides GitHub import actions while a publication is running', async () => {
    const baselineContent = contentFor('# Sample body')
    fileResponses.push(
      response(
        fileResponse({
          content: contentFor('A GitHub edit to the article.'),
        }),
      ),
    )
    renderPublish(
      {},
      {
        article: { ...article, publication: publicationState() },
        baselineContent,
      },
    )
    await waitForText('section[aria-label="本番公開"] h2', '本番公開しています')

    expectState(
      {
        notice: document.querySelector(
          'section[aria-label="公開先からの変更"]',
        ),
        importButton: buttonState('本文に取り込む'),
        updateButton: buttonState('取り込まずに PR を更新'),
      },
      {
        notice: null,
        importButton: null,
        updateButton: null,
      },
    )
  })

  it('keeps the publication section exclusive when the article changes during a running publication', async () => {
    const mdxDestination: ExportDestination = {
      ...destination,
      format: 'mdx',
    }
    const changedBody = '# Changed while CI is running'
    const exportedChangedBody = await exportArticleBody(
      changedBody,
      'mdx',
    ).match(
      (body) => body,
      (error) => {
        throw error
      },
    )
    fileResponses.push(
      response(fileResponse({ content: contentFor('# Sample body') })),
    )
    renderPublish(
      {},
      {
        destinations: [mdxDestination],
        body: '# Sample body',
        article: {
          ...article,
          publication: publicationState({ stage: 'ci_wait' }),
        },
      },
    )
    await waitForText(
      'section[aria-label="PR"] p',
      'PR #14 は本文と同じ内容です (08:16 に更新)。公開が終わるまで更新できません。',
    )
    let resolvePreservedBody: ((value: string) => void) | undefined
    bodySpellingDelay.promise = new Promise((resolve) => {
      resolvePreservedBody = resolve
    })
    bodySpellingDelay.started = false
    const currentDoc = doc
    if (currentDoc === undefined) throw new Error('Expected the article doc')
    await act(async () => {
      setBody(currentDoc, changedBody)
      await Promise.resolve()
    })
    await waitForReact(() => {
      if (!bodySpellingDelay.started) {
        throw new Error('Waiting for destination spelling comparison')
      }
    })
    await act(async () => {
      resolvePreservedBody?.(exportedChangedBody)
      await bodySpellingDelay.promise
    })
    await waitForText(
      'section[aria-label="PR"] p',
      'PR #14 は公開が終わるまで更新できません。',
    )

    expectState(
      {
        heading: document.querySelector('section[aria-label="本番公開"] h2')
          ?.textContent,
        subtitle:
          document.querySelector('section[aria-label="本番公開"] h2 + p')
            ?.textContent ?? null,
        paragraphs: [
          ...document.querySelectorAll('section[aria-label="本番公開"] p'),
        ].map(({ textContent }) => textContent),
        updateButton: buttonState('PR #14 を更新'),
        pullMessage: document.querySelector('section[aria-label="PR"] p')
          ?.textContent,
      },
      {
        heading: '本番公開しています',
        subtitle: null,
        paragraphs: [
          '画面を閉じても続きます。本文はそのまま書けますが、公開されるのは PR に入っている内容です。',
        ],
        updateButton: null,
        pullMessage: 'PR #14 は公開が終わるまで更新できません。',
      },
    )
  })

  it.each([
    {
      articleState: 'unpublished',
      file: fileResponse({ content: contentFor('# Sample body') }),
      publication: publicationState({ stage: 'ci_wait' }),
      message: 'この記事はまだ公開していません。',
    },
    {
      articleState: 'published',
      file: fileResponse({
        path: 'posts/2031-01-02-sample-entry.md',
        published: {
          path: 'posts/2031-01-02-sample-entry.md',
          date: '2031-01-02T14:05:00+09:00',
        },
      }),
      publication: publicationState({
        date_to_apply: '2031-01-02T14:05:00+09:00',
        is_update: true,
        path: 'posts/2031-01-02-sample-entry.md',
        stage: 'ci_wait',
      }),
      message: '2031-01-02 14:05 (+09:00) に公開しました。',
    },
  ])(
    'keeps the $articleState article message while publication runs and refresh fails',
    async ({ file, publication, message }) => {
      fileResponses.push(response(file))
      let resolveFileResponse: ((response: Response) => void) | undefined
      const view = renderPublish()
      await waitForReact(() => {
        if (readPublicationMessage() !== message) {
          throw new Error('Waiting for the article publication message')
        }
      })
      pendingFileResponse = new Promise<Response>((resolve) => {
        resolveFileResponse = resolve
      })
      view.updateArticle({ ...article, publication })
      await waitForReact(() => {
        if (getFileRequestCount() !== 2) {
          throw new Error('Waiting for the running publication refresh')
        }
      })

      expectState(
        {
          message: readPublicationMessage(),
          heading: document.querySelector('section[aria-label="本番公開"] h2')
            ?.textContent,
          fileRequests: getFileRequestCount(),
        },
        {
          message,
          heading: '本番公開しています',
          fileRequests: 2,
        },
      )

      const failedResponse = Response.json(
        { error: 'remote unavailable' },
        { status: 500 },
      )
      await act(async () => {
        resolveFileResponse?.(failedResponse)
        await waitForReact(() => {
          if (!failedResponse.bodyUsed) {
            throw new Error(
              'Waiting for the failed refresh response to be read',
            )
          }
        })
      })

      expectState(
        {
          message: readPublicationMessage(),
          heading: document.querySelector('section[aria-label="本番公開"] h2')
            ?.textContent,
          fileRequests: getFileRequestCount(),
        },
        {
          message,
          heading: '本番公開しています',
          fileRequests: 2,
        },
      )
    },
  )

  it('shows only the waiting state when the ready article target becomes invalid', async () => {
    fileResponses.push(response(fileResponse()))
    const view = renderPublish()
    await waitForButton('PR #14 を更新')
    view.updateArticle({ ...article, exportSlug: 'invalid slug' })
    await waitForText(
      '[role="alert"]',
      '! 英数字と . _ - だけを使えます。先頭は英数字にしてください。',
    )
    await waitForText(
      'section[aria-label="本番公開"] p',
      'PR をマージして、読者が見られるようにします。',
    )

    expectState(
      {
        badge: document.querySelector('section[aria-label="本番公開"] > span')
          ?.textContent,
        heading: document.querySelector('section[aria-label="本番公開"] h2')
          ?.textContent,
        paragraphs: [
          ...document.querySelectorAll('section[aria-label="本番公開"] p'),
        ].map(({ textContent }) => textContent),
        buttons: [
          ...document.querySelectorAll<HTMLButtonElement>(
            'section[aria-label="本番公開"] button',
          ),
        ].map(({ textContent, disabled }) => ({ text: textContent, disabled })),
        publishButton: buttonState('本番公開する'),
        retryButton: buttonState('もう一度公開する'),
        fileRequests: getFileRequestCount(),
        slugError: document.querySelector('[role="alert"]')?.textContent,
      },
      {
        badge: '2',
        heading: '本番公開',
        paragraphs: ['PR をマージして、読者が見られるようにします。'],
        buttons: [],
        publishButton: null,
        retryButton: null,
        fileRequests: 1,
        slugError:
          '! 英数字と . _ - だけを使えます。先頭は英数字にしてください。',
      },
    )
  })

  it('does not link to the article URL while a publication is running', async () => {
    const published = {
      path: 'posts/2031-01-02-sample-entry.md',
      date: '2031-01-02T14:05:00+09:00',
    }
    const datedDestination: ExportDestination = {
      ...destination,
      path_template: 'posts/{date}-{slug}.md',
      article_url_template: 'https://blog.example.test/posts/{date}-{slug}',
    }
    fileResponses.push(
      response(
        fileResponse({
          path: published.path,
          published,
        }),
      ),
    )
    renderPublish(
      {},
      {
        article: {
          ...article,
          publication: publicationState({
            date_to_apply: published.date,
            is_update: true,
            path: published.path,
            stage: 'ci_wait',
          }),
        },
        destinations: [datedDestination],
      },
    )
    await waitForText('section[aria-label="本番公開"] h2', '本番公開しています')
    await waitForReact(() => {
      if (
        readPublicationMessage() !==
        '2031-01-02 14:05 (+09:00) に公開しました。'
      ) {
        throw new Error('Waiting for the published article response')
      }
    })

    expectState(
      {
        details: readPublicationDetails(),
      },
      {
        details: [
          {
            label: '公開日時',
            value: '2031-01-02 14:05 (+09:00)初回のまま',
            href: null,
          },
          {
            label: 'URL',
            value: 'https://blog.example.test/posts/2031-01-02-sample-entry',
            href: null,
          },
          {
            label: 'ファイル名',
            value: 'posts/2031-01-02-sample-entry.md',
            href: null,
          },
        ],
      },
    )
  })

  it('does not link to the article URL while a published article is ready for an update', async () => {
    const published = {
      path: 'posts/2031-01-02-sample-entry.md',
      date: '2031-01-02T14:05:00+09:00',
    }
    const datedDestination: ExportDestination = {
      ...destination,
      path_template: 'posts/{date}-{slug}.md',
      article_url_template: 'https://blog.example.test/posts/{date}-{slug}',
    }
    fileResponses.push(
      response(
        fileResponse({
          path: published.path,
          content: contentFor(
            '# Sample body',
            `title: "Sample article"\ndate: ${published.date}`,
          ),
          published,
        }),
      ),
    )
    renderPublish(
      {},
      {
        article: {
          ...article,
          exportFrontmatter: `title: "Sample article"\ndate: ${published.date}`,
        },
        destinations: [datedDestination],
      },
    )
    await waitForButton('本番公開する')

    expectState(
      {
        details: readPublicationDetails(),
      },
      {
        details: [
          {
            label: '公開日時',
            value: '2031-01-02 14:05 (+09:00)初回のまま',
            href: null,
          },
          {
            label: 'URL',
            value: 'https://blog.example.test/posts/2031-01-02-sample-entry',
            href: null,
          },
          {
            label: 'ファイル名',
            value: 'posts/2031-01-02-sample-entry.md',
            href: null,
          },
        ],
      },
    )
  })

  it('shows synchronized publication progress while the first file check is pending', async () => {
    let resolveFileResponse: ((response: Response) => void) | undefined
    pendingFileResponse = new Promise<Response>((resolve) => {
      resolveFileResponse = resolve
    })
    renderPublish(
      {},
      {
        article: {
          ...article,
          publication: publicationState({ stage: 'ci_wait' }),
        },
      },
    )
    await waitForText('section[aria-label="本番公開"] h2', '本番公開しています')

    expectState(
      {
        prNotice: document.querySelector('section[aria-label="PR"] p')
          ?.textContent,
        prCheckNotice:
          document.querySelector('section[aria-label="PR"] p[role="status"]')
            ?.textContent ?? null,
        prMark: document.querySelector('section[aria-label="PR"] > div > span')
          ?.textContent,
        publicationHeading: document.querySelector(
          'section[aria-label="本番公開"] h2',
        )?.textContent,
        stages: document.querySelector('section[aria-label="本番公開"] ol')
          ?.textContent,
        publishButton: buttonState('本番公開する'),
      },
      {
        prNotice: 'PR #14 は公開が終わるまで更新できません。',
        prCheckNotice: null,
        prMark: '✓',
        publicationHeading: '本番公開しています',
        stages:
          '✓公開日時とファイル名を PR に反映◐CI の完了を待っています○マージ',
        publishButton: null,
      },
    )

    act(() => {
      resolveFileResponse?.(Response.json(fileResponse()))
    })
  })

  it('keeps publication progress visible when the article file check fails', async () => {
    fileResponses.push({ error: new Error('file unavailable') })
    renderPublish(
      {},
      {
        article: {
          ...article,
          publication: publicationState({ stage: 'ci_wait' }),
        },
      },
    )
    await waitForText('section[aria-label="本番公開"] h2', '本番公開しています')

    expectState(
      {
        publicationHeading: document.querySelector(
          'section[aria-label="本番公開"] h2',
        )?.textContent,
        prNotice: document.querySelector('section[aria-label="PR"] p')
          ?.textContent,
        prCheckFailure:
          document.querySelector('section[aria-label="PR"] [role="alert"]')
            ?.textContent ?? null,
        checkNotice:
          document.querySelector('section[aria-label="PR"] p[role="status"]')
            ?.textContent ?? null,
      },
      {
        publicationHeading: '本番公開しています',
        prNotice: 'PR #14 は公開が終わるまで更新できません。',
        prCheckFailure: null,
        checkNotice: null,
      },
    )
  })

  it('uses the initial article file response for an already published article', async () => {
    const published = {
      path: 'posts/sample-entry.md',
      date: '2032-04-09T05:16:00+09:00',
    }
    fileResponses.push(
      response(
        fileResponse({
          content: contentFor('# Sample body'),
          pull_request: mergedPull,
          published,
        }),
      ),
    )
    renderPublish(
      {},
      {
        article: {
          ...article,
          publication: publicationState({
            status: 'published',
            stage: 'merge',
          }),
        },
      },
    )
    await waitForText('section[aria-label="本番公開"] h2', '本番公開')

    expectState(
      {
        heading: document.querySelector('section[aria-label="本番公開"] h2')
          ?.textContent,
        fileRequests: getFileRequestCount(),
        pullRefreshes: reloadPulls.mock.calls.length,
      },
      { heading: '本番公開', fileRequests: 1, pullRefreshes: 0 },
    )
  })

  it('does not show publication progress or refresh pulls for a publication already completed on open', async () => {
    let resolveFileResponse: ((response: Response) => void) | undefined
    pendingFileResponse = new Promise<Response>((resolve) => {
      resolveFileResponse = resolve
    })
    renderPublish(
      {},
      {
        article: {
          ...article,
          publication: publicationState({
            status: 'published',
            stage: 'merge',
          }),
        },
      },
    )
    await waitForReact(() => {
      if (getFileRequestCount() !== 1) {
        throw new Error('Waiting for the initial article file request')
      }
    })

    expectState(
      {
        publicationSection: document.querySelector(
          'section[aria-label="本番公開"]',
        ),
        pullRefreshes: reloadPulls.mock.calls.length,
      },
      { publicationSection: null, pullRefreshes: 0 },
    )

    act(() => {
      resolveFileResponse?.(
        Response.json(
          fileResponse({
            content: contentFor('# Sample body'),
            pull_request: mergedPull,
            published: {
              path: 'posts/sample-entry.md',
              date: '2032-04-09T05:16:00+09:00',
            },
          }),
        ),
      )
    })
    await waitForText('section[aria-label="本番公開"] h2', '本番公開')

    expectState(
      {
        heading: document.querySelector('section[aria-label="本番公開"] h2')
          ?.textContent,
        fileRequests: getFileRequestCount(),
        pullRefreshes: reloadPulls.mock.calls.length,
      },
      { heading: '本番公開', fileRequests: 1, pullRefreshes: 0 },
    )
  })

  it('refreshes the file after reflection completes and after publication fails', async () => {
    const matchingFile = response(
      fileResponse({ content: contentFor('# Sample body') }),
    )
    fileResponses.push(matchingFile, matchingFile, matchingFile)
    const view = renderPublish(
      {},
      {
        article: {
          ...article,
          publication: publicationState({ stage: 'reflection' }),
        },
      },
    )
    await waitForText('section[aria-label="本番公開"] h2', '本番公開しています')

    view.updateArticle({
      ...article,
      publication: publicationState({ stage: 'ci_wait' }),
    })
    await waitForReact(() => {
      if (getFileRequestCount() !== 2) {
        throw new Error('Waiting for the reflection refresh')
      }
    })

    view.updateArticle({
      ...article,
      publication: publicationState({
        status: 'failed',
        stage: 'ci_wait',
        failure: {
          kind: 'check_failure',
          details: '',
          paths: [],
          checks: [{ name: 'lint', url: 'https://ci.example.test/run/14' }],
        },
      }),
    })
    await waitForReact(() => {
      if (getFileRequestCount() !== 3) {
        throw new Error('Waiting for the failed publication refresh')
      }
    })
    await waitForText(
      'section[aria-label="本番公開"] [role="alert"]',
      '! CI の check が失敗しました。',
    )

    expectState(
      {
        fileRequests: getFileRequestCount(),
        publicationRefreshes: reloadPulls.mock.calls.length,
        failure: document.querySelector(
          'section[aria-label="本番公開"] [role="alert"]',
        )?.textContent,
      },
      {
        fileRequests: 3,
        publicationRefreshes: 0,
        failure: '! CI の check が失敗しました。',
      },
    )
  })

  it('sends only one publication request when the button is pressed twice', async () => {
    const matchingFile = response(
      fileResponse({ content: contentFor('# Sample body') }),
    )
    fileResponses.push(matchingFile, matchingFile)
    let resolvePublicationResponse: ((response: Response) => void) | undefined
    pendingPublicationResponse = new Promise<Response>((resolve) => {
      resolvePublicationResponse = resolve
    })
    renderPublish(
      {},
      {
        article: {
          ...article,
          publication: publicationState({
            status: 'failed',
            failure: {
              kind: 'check_failure',
              details: '',
              paths: [],
              checks: [{ name: 'lint', url: 'https://ci.example.test/run/14' }],
            },
          }),
        },
      },
    )
    await waitForButton('もう一度公開する')
    const button = [
      ...document.querySelectorAll<HTMLButtonElement>('button'),
    ].find(({ textContent }) => textContent === 'もう一度公開する')
    if (button === undefined)
      throw new Error('The publication button is missing')
    act(() => {
      button.click()
      button.click()
    })
    await waitForReact(() => {
      if (
        requests.filter(({ url }) => url.endsWith('/publication')).length !== 1
      )
        throw new Error('Waiting for one publication request')
    })

    expectState(
      {
        heading: document.querySelector('section[aria-label="本番公開"] h2')
          ?.textContent,
        paragraphs: [
          ...document.querySelectorAll('section[aria-label="本番公開"] p'),
        ].map(({ textContent }) => textContent),
        checkLinks: [
          ...document.querySelectorAll<HTMLAnchorElement>(
            'section[aria-label="本番公開"] a',
          ),
        ].map(({ textContent, href }) => ({ text: textContent, href })),
        publishButton: buttonState('もう一度公開する'),
        failure: document.querySelector('[role="alert"]')?.textContent ?? null,
        publicationPosts: requests.filter(({ url }) =>
          url.endsWith('/publication'),
        ).length,
      },
      {
        heading: '本番公開',
        paragraphs: [
          '! CI の check が失敗しました。',
          '公開は止まり、PR は残っています。',
          'lint ログを見る ↗',
          '原因を直してから、もう一度公開してください。公開日時とファイル名は、押した時刻で決め直します。',
        ],
        checkLinks: [
          {
            text: 'ログを見る ↗',
            href: 'https://ci.example.test/run/14',
          },
        ],
        publishButton: { label: 'もう一度公開する', disabled: true },
        failure: '! CI の check が失敗しました。',
        publicationPosts: 1,
      },
    )

    act(() => {
      resolvePublicationResponse?.(new Response(null, { status: 202 }))
    })
  })

  it('ignores a late publication error after synchronized failure arrives', async () => {
    const matchingFile = response(
      fileResponse({ content: contentFor('# Sample body') }),
    )
    fileResponses.push(matchingFile, matchingFile)
    let resolvePublicationResponse: ((response: Response) => void) | undefined
    pendingPublicationResponse = new Promise<Response>((resolve) => {
      resolvePublicationResponse = resolve
    })
    const view = renderPublish()
    await waitForButton('本番公開する')
    await clickButton('本番公開する')
    await waitForReact(() => {
      if (
        requests.filter(({ url }) => url.endsWith('/publication')).length !== 1
      ) {
        throw new Error('Waiting for the publication request')
      }
    })

    view.updateArticle({
      ...article,
      publication: publicationState({
        status: 'failed',
        failure: {
          kind: 'check_failure',
          details: '',
          paths: [],
          checks: [{ name: 'lint', url: 'https://ci.example.test/run/14' }],
        },
      }),
    })
    await waitForText(
      'section[aria-label="本番公開"] [role="alert"]',
      '! CI の check が失敗しました。',
    )

    await act(async () => {
      resolvePublicationResponse?.(
        Response.json({ error: 'server failed' }, { status: 500 }),
      )
      await Promise.resolve()
      await Promise.resolve()
    })

    expectState(
      {
        failure: document.querySelector(
          'section[aria-label="本番公開"] [role="alert"]',
        )?.textContent,
        retryButton: buttonState('もう一度公開する'),
        publicationPosts: requests.filter(({ url }) =>
          url.endsWith('/publication'),
        ).length,
      },
      {
        failure: '! CI の check が失敗しました。',
        retryButton: { label: 'もう一度公開する', disabled: false },
        publicationPosts: 1,
      },
    )
  })

  it('keeps the ready state while a publication request is pending', async () => {
    const matchingFile = response(
      fileResponse({ content: contentFor('# Sample body') }),
    )
    fileResponses.push(matchingFile, matchingFile)
    pendingPublicationResponse = new Promise(() => {})
    const view = renderPublish()
    await waitForButton('本番公開する')
    await clickButton('本番公開する')
    await waitForReact(() => {
      if (
        requests.filter(({ url }) => url.endsWith('/publication')).length !== 1
      ) {
        throw new Error('Waiting for one publication request')
      }
    })
    view.updateBody('# Changed while the request is pending')
    await waitForButton('PR #14 を更新')

    expectState(
      {
        heading: document.querySelector('section[aria-label="本番公開"] h2')
          ?.textContent,
        progress: document.querySelector('section[aria-label="本番公開"] ol'),
        publishButton: buttonState('本番公開する'),
        updateButton: buttonState('PR #14 を更新'),
        date: [
          ...document.querySelectorAll('section[aria-label="本番公開"] dt'),
        ].find(({ textContent }) => textContent === '公開日時')
          ?.nextElementSibling?.textContent,
        fileName: [
          ...document.querySelectorAll('section[aria-label="本番公開"] dt'),
        ].find(({ textContent }) => textContent === 'ファイル名')
          ?.nextElementSibling?.textContent,
        publicationPosts: requests.filter(({ url }) =>
          url.endsWith('/publication'),
        ).length,
        articlePosts: requests.filter(
          ({ method, url }) =>
            method === 'POST' && !url.endsWith('/publication'),
        ).length,
      },
      {
        heading: '本番公開',
        progress: null,
        publishButton: { label: '本番公開する', disabled: true },
        updateButton: { label: 'PR #14 を更新', disabled: true },
        date: 'ボタンを押した時刻',
        fileName: 'posts/sample-entry.md',
        publicationPosts: 1,
        articlePosts: 0,
      },
    )
  })

  it('keeps completed publication stages visible until the article file refresh finishes', async () => {
    const published = {
      path: 'posts/2032-04-09-sample-entry.md',
      date: '2032-04-09T05:16:00+09:00',
    }
    const datedDestination: ExportDestination = {
      ...destination,
      path_template: 'posts/{date}-{slug}.md',
      article_url_template: 'https://blog.example.test/posts/{date}-{slug}',
    }
    const publishedArticle = {
      ...article,
      exportFrontmatter: `title: "Sample article"\ndate: ${published.date}`,
    }
    const publishedContent = contentFor(
      '# Sample body',
      publishedArticle.exportFrontmatter,
    )
    fileResponses.push(
      response(
        fileResponse({
          path: published.path,
          content: publishedContent,
          pull_request: {
            number: 13,
            url: 'https://github.com/example/blog/pull/13',
            state: 'merged',
          },
          published,
        }),
      ),
    )
    const view = renderPublish(
      {},
      { article: publishedArticle, destinations: [datedDestination] },
    )
    await waitForText('section[aria-label="本番公開"] h2', '本番公開')
    let resolveFileResponse: ((response: Response) => void) | undefined
    pendingFileResponse = new Promise<Response>((resolve) => {
      resolveFileResponse = resolve
    })
    view.updateArticle({
      ...publishedArticle,
      publication: publicationState({
        date_to_apply: published.date,
        is_update: true,
        status: 'published',
        stage: 'merge',
      }),
    })
    await waitForText('section[aria-label="本番公開"] h2', '本番公開しています')

    expectState(
      {
        heading: document.querySelector('section[aria-label="本番公開"] h2')
          ?.textContent,
        date: [
          ...document.querySelectorAll('section[aria-label="本番公開"] dt'),
        ].find(({ textContent }) => textContent === '公開日時')
          ?.nextElementSibling?.textContent,
        stages: document.querySelector('section[aria-label="本番公開"] ol')
          ?.textContent,
        reloadCount: reloadPulls.mock.calls.length,
      },
      {
        heading: '本番公開しています',
        date: '2032-04-09 05:16 (+09:00)初回のまま',
        stages: '✓CI の完了待ち✓マージ',
        reloadCount: 1,
      },
    )

    act(() => {
      resolveFileResponse?.(
        Response.json(
          fileResponse({
            path: published.path,
            content: publishedContent,
            pull_request: mergedPull,
            published,
          }),
        ),
      )
    })
    await waitForReact(() => {
      if (reloadPulls.mock.calls.length !== 1) {
        throw new Error('Waiting for the pull request refresh')
      }
      if (
        document.querySelector('section[aria-label="本番公開"] h2')
          ?.textContent !== '本番公開'
      ) {
        throw new Error('Waiting for the completed publication details')
      }
    })

    expectState(
      {
        heading: document.querySelector('section[aria-label="本番公開"] h2')
          ?.textContent,
        details: [
          ...document.querySelectorAll('section[aria-label="本番公開"] dt'),
        ].map((label) => [
          label.textContent,
          label.nextElementSibling?.textContent,
        ]),
        urlHref:
          document
            .querySelector('section[aria-label="本番公開"] dd a')
            ?.getAttribute('href') ?? null,
        refreshCount: reloadPulls.mock.calls.length,
        fileRequests: getFileRequestCount(),
      },
      {
        heading: '本番公開',
        details: [
          ['公開日時', '2032-04-09 05:16 (+09:00)'],
          ['URL', 'https://blog.example.test/posts/2032-04-09-sample-entry ↗'],
          ['ファイル名', 'posts/2032-04-09-sample-entry.md'],
        ],
        urlHref: 'https://blog.example.test/posts/2032-04-09-sample-entry',
        refreshCount: 1,
        fileRequests: 2,
      },
    )
  })

  it('hides an article-changed failure once the open pull request matches the article again', async () => {
    const matchingFile = response(
      fileResponse({ content: contentFor('# Sample body') }),
    )
    fileResponses.push(matchingFile, matchingFile)
    renderPublish(
      {},
      {
        article: {
          ...article,
          publication: publicationState({
            status: 'failed',
            failure: {
              kind: 'article_changed',
              details: '',
              paths: [],
              checks: [],
            },
          }),
        },
      },
    )
    await waitForButton('本番公開する')

    expectState(
      {
        publish: buttonState('本番公開する'),
        retry: buttonState('もう一度公開する'),
        alert: document.querySelector('[role="alert"]')?.textContent ?? null,
      },
      {
        publish: { label: '本番公開する', disabled: false },
        retry: null,
        alert: null,
      },
    )
  })
})
