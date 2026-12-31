import { err, errAsync, ok, okAsync } from 'neverthrow'
import { act, type Dispatch, type SetStateAction, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import * as Y from 'yjs'

import { setBody } from '#article/body'
import { exportArticleBody } from '#article/export'
import { ArticlePublishContainer } from '#components/article-publish-container'
import type { ArticlePull, ExportDestination } from '#lib/article-export-api'
import type { Article, SyncClientApi } from '#lib/sync-client'
import { SyncClientError } from '#lib/sync-client-errors'

vi.mock('#article/export', { spy: true })

vi.mock('#components/text-diff-view', () => ({
  TextDiffView: ({
    original,
    modified,
  }: {
    original: string
    modified: string
  }) => (
    <div data-testid="text-diff">
      <output data-testid="diff-original">{original}</output>
      <output data-testid="diff-modified">{modified}</output>
    </div>
  ),
}))

type ArticleExportSettings = Parameters<
  SyncClientApi['updateArticleExportSettings']
>[1]

let root: Root | undefined
let doc: Y.Doc | undefined
let requests: Array<{ method: string; url: string; body: unknown }> = []
let getResponses: Array<{ status: number; payload: unknown }> = []
let postResponses: Array<{ status: number; payload: unknown }> = []
let settingsUpdates: Array<{ id: string; settings: ArticleExportSettings }> = []
let pendingGetResponse: Promise<Response> | undefined
let settingsUpdateError: SyncClientError | undefined
let setArticleState: Dispatch<SetStateAction<Article>> | undefined

const article: Article = {
  id: 'article-one',
  createdAt: new Date(2026, 0, 15).getTime(),
  title: 'Sample article',
  exportDestinationId: 'sample-site',
  exportSlug: 'sample-post',
  exportFrontmatter: 'title: "Sample article"\ndate: "2026-01-15"',
}

const destination: ExportDestination = {
  id: 'sample-site',
  repository: 'example/site',
  base_branch: 'main',
  path_template: 'posts/{slug}.md',
  article_url_template: null,
  format: 'markdown',
  frontmatter_template: 'title: {{ title }}\ndate: {{ date }}',
  frontmatter_fields: [],
}
const destinations: ExportDestination[] = [destination]

const reloadPulls = vi.fn<() => void>()

const destinationFacts = [
  'リポジトリexample/site',
  '取り込み先main',
  'パスposts/{slug}.md',
  '形式Markdown',
]

function articleWithoutFrontmatter(overrides: Partial<Article> = {}): Article {
  const nextArticle = { ...article, ...overrides }
  if (!('exportFrontmatter' in overrides)) delete nextArticle.exportFrontmatter
  return nextArticle
}

function renderPublish(
  settings: Partial<Article> = {},
  options: {
    article?: Article
    destinations?: ExportDestination[]
    body?: string
    pull?: ArticlePull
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
        articlePulls={{ read: () => options.pull, reload: reloadPulls }}
        client={client}
        destinations={currentDestinations}
        doc={currentDoc}
      />
    )
  }

  act(() => {
    root?.render(<Harness />)
  })
  return (nextArticle: Article) => {
    act(() => {
      setArticleState?.(nextArticle)
    })
  }
}

function isButtonDisabled(label: string) {
  return [...document.querySelectorAll('button')].find(
    (button) => button.textContent === label,
  )?.disabled
}

function hasButton(label: string) {
  return [...document.querySelectorAll('button')].some(
    (button) => button.textContent === label,
  )
}

function readDiffContents() {
  return [
    document.querySelector('[data-testid="diff-original"]')?.textContent ?? '',
    document.querySelector('[data-testid="diff-modified"]')?.textContent ?? '',
  ]
}

async function waitForDiff() {
  await vi.waitFor(() => {
    if (!document.querySelector('[data-testid="text-diff"]'))
      throw new Error('Waiting for the prepared diff')
  })
}

async function clickAndWait(label: string, waitForState: () => Promise<void>) {
  await act(async () => {
    await page.getByRole('button', { name: label }).click()
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
  })
  await waitForState()
}

async function selectDestination(name: string) {
  await act(async () => {
    await page.getByRole('combobox', { name: '公開先' }).click()
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
  })
  await vi.waitFor(() => {
    if (
      document
        .querySelector('[aria-label="公開先"]')
        ?.getAttribute('aria-expanded') !== 'true' ||
      !document.querySelector('[role="listbox"]') ||
      ![...document.querySelectorAll('[role="option"]')].some(
        (option) => option.textContent.trim() === name,
      )
    )
      throw new Error('Waiting for the publishing destination options')
  })
  await act(async () => {
    await page.getByRole('option', { name }).click()
  })
}

async function waitForFrontmatter(expected: string, errorMessage: string) {
  await vi.waitFor(() => {
    if (readDestinationState().frontmatter !== expected)
      throw new Error(errorMessage)
  })
}

async function fillTextbox(label: string, value: string) {
  await act(async () => {
    await userEvent.fill(page.getByRole('textbox', { name: label }), value)
  })
}

async function waitForPublishedLink() {
  await vi.waitFor(() => {
    if (
      !document.querySelector(
        'a[href="https://github.com/example/site/pull/12"]',
      )
    )
      throw new Error('Waiting for the pull request link')
  })
}

function readPublishActionState(
  disabledAfterSlugChange: boolean | undefined,
  disabledAfterFrontmatterChange: boolean | undefined,
  disabledAfterBodyChange: boolean | undefined,
) {
  return {
    disabledAfterSlugChange,
    disabledAfterFrontmatterChange,
    disabledAfterBodyChange,
    requests: [...requests],
  }
}

function readInvalidSlugState(disabled: boolean | undefined) {
  return { disabled, requests }
}

function readPublishedState(
  diffContents: string[],
  publishedHref: string | null | undefined,
) {
  return { diffContents, publishedHref, settingsUpdates, requests }
}

function readConflictPublishState(
  refreshedState: ReturnType<typeof readConflictState>,
  diffContents: string[],
  publishedHref: string | null | undefined,
) {
  return {
    refreshedState,
    publishedState: readPublishedState(diffContents, publishedHref),
  }
}

function readPublishSaveFailureState() {
  return {
    error: document.querySelector('[role="alert"]')?.textContent,
    settingsUpdates: [...settingsUpdates],
    requests,
  }
}

function readPublishRetryState() {
  return {
    error: document.querySelector('[role="alert"]')?.textContent ?? null,
    frontmatter: readDestinationState().frontmatter,
    diffContents: readDiffContents(),
    publishButtonDisabled: isButtonDisabled('PR を作成') ?? null,
    settingsUpdates: [...settingsUpdates],
    requests: [...requests],
  }
}

function readPublishRetryResult(
  failedState: ReturnType<typeof readPublishRetryState>,
  diffContents: string[],
  publishedHref: string | null | undefined,
) {
  return {
    failedState,
    publishedState: readPublishedState(diffContents, publishedHref),
  }
}

function readPreparedTitleChangeState() {
  return {
    frontmatter: readDestinationState().frontmatter,
    diffContents: readDiffContents(),
    publishButtonDisabled: isButtonDisabled('PR を作成') ?? null,
    requests,
  }
}

function readReopenedFrontmatter(firstOpen: string | null) {
  return [firstOpen, readDestinationState().frontmatter]
}

function readConflictState(publishButtonAfterConflict: boolean) {
  return {
    publishButtonAfterConflict,
    error: document.querySelector('[role="alert"]')?.textContent ?? null,
    status: document.querySelector('[role="status"]')?.textContent ?? null,
    diffContents: document.querySelector('[data-testid="text-diff"]')
      ? readDiffContents()
      : null,
    publishButtonDisabled: isButtonDisabled('PR を作成') ?? null,
    requests: [...requests],
  }
}

async function exerciseConflictRefresh(
  afterInitialDiff: () => void = () => {},
) {
  const datedDestination: ExportDestination = {
    ...destination,
    path_template: 'posts/{date}-{slug}.md',
  }
  renderPublish(
    {},
    {
      article: articleWithoutFrontmatter({
        exportFrontmatter: 'title: {{ title }}\ndate: {{ date }}',
      }),
      destinations: [datedDestination],
    },
  )
  getResponses.push({
    status: 200,
    payload: {
      path: 'posts/2026-01-15-sample-post.md',
      content: 'Old body',
      sha: 'base-sha',
      published: null,
    },
  })
  postResponses.push({ status: 409, payload: { error: 'The file changed.' } })
  await clickAndWait('差分を見る', waitForDiff)
  afterInitialDiff()
  let resolvePendingGet: ((response: Response) => void) | undefined
  const pendingRefresh = new Promise<Response>((resolve) => {
    resolvePendingGet = resolve
  })
  pendingGetResponse = pendingRefresh
  await clickAndWait('PR を作成', async () => {
    await vi.waitFor(() => {
      if (
        requests.length !== 3 ||
        document.querySelector('[role="status"]')?.textContent !==
          '公開先を確認しています…' ||
        document.querySelector('[role="alert"]')?.textContent !==
          '公開先のファイルが変更されています。'
      )
        throw new Error('Waiting for the automatic diff refresh')
    })
  })
  const refreshingState = readConflictState(hasButton('PR を作成'))
  await act(async () => {
    resolvePendingGet?.(
      Response.json({
        path: 'posts/2026-01-15-sample-post.md',
        content: 'Latest body',
        sha: 'latest-sha',
        published: null,
      }),
    )
    await pendingRefresh
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
  })
  await vi.waitFor(() => {
    if (
      document.querySelector('[role="status"]') ||
      document.querySelector('[role="alert"]')?.textContent !==
        '公開先のファイルが変更されています。最新の差分を取り直しました。'
    )
      throw new Error('Waiting for the refreshed diff')
  })

  const refreshedState = readConflictState(hasButton('PR を作成'))

  return {
    refreshingState,
    refreshedState,
  }
}

function readPublishSummary() {
  return {
    facts: [...document.querySelectorAll('dl > div')].map(
      ({ textContent }) => textContent,
    ),
    resolvedPath:
      document.querySelector('[aria-label="解決後のパス"]')?.textContent ??
      null,
    diffSize: document.querySelector('h2 + span')?.textContent ?? null,
  }
}

function readSlugState() {
  const input = document.querySelector<HTMLInputElement>(
    'input[aria-label="slug"]',
  )
  const slugButton = document.querySelector<HTMLButtonElement>(
    'button[aria-label="slug を変更"]',
  )
  const textarea = document.querySelector<HTMLTextAreaElement>('textarea')
  const alerts = [...document.querySelectorAll('[role="alert"]')].map(
    ({ textContent }) => textContent,
  )
  return {
    input: input?.value ?? null,
    inputFocused: input !== null && document.activeElement === input,
    inputBorderColor:
      input === null ? null : getComputedStyle(input).borderColor,
    displayValue:
      slugButton?.parentElement?.querySelector('span')?.textContent ?? null,
    slugError:
      alerts.find(
        (message) => message.includes('slug') || message.includes('英数字と'),
      ) ?? null,
    dateError: alerts.find((message) => message.includes('date')) ?? null,
    dateInputInvalid: textarea?.getAttribute('aria-invalid') ?? null,
    path:
      document.querySelector('[aria-label="解決後のパス"]')?.textContent ??
      null,
    showDiffDisabled: isButtonDisabled('差分を見る') ?? null,
    publishDisabled: isButtonDisabled('PR を作成') ?? null,
    settingsUpdates: [...settingsUpdates],
  }
}

function readFrontmatterAccessibilityState() {
  const textarea = document.querySelector<HTMLTextAreaElement>('textarea')
  const label = [...document.querySelectorAll<HTMLLabelElement>('label')].find(
    ({ htmlFor }) => htmlFor === textarea?.id,
  )
  const descriptionIds = textarea?.getAttribute('aria-describedby')?.split(' ')
  const description = descriptionIds
    ?.map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ')

  return {
    label: label?.textContent.trim() ?? null,
    description: description?.replace(/\s+/g, ' ').trim() ?? null,
  }
}

function readFrontmatterTemplateState() {
  return {
    destination: readDestinationState(),
    frontmatter: readFrontmatterAccessibilityState(),
  }
}

function readSlugStateSequence(...states: ReturnType<typeof readSlugState>[]) {
  return states
}

async function openSlugEditor() {
  await act(async () => {
    await page.getByRole('button', { name: 'slug を変更' }).click()
  })
  await vi.waitFor(() => {
    const input = document.querySelector<HTMLInputElement>(
      'input[aria-label="slug"]',
    )
    if (input === null || document.activeElement !== input)
      throw new Error('Waiting for the slug editor to focus')
  })
}

async function pressKey(key: string) {
  await act(async () => {
    await userEvent.keyboard(key)
  })
}

async function saveSlug(value: string) {
  await openSlugEditor()
  await fillTextbox('slug', value)
  await pressKey('{Enter}')
  await vi.waitFor(() => {
    if (document.querySelector('input[aria-label="slug"]'))
      throw new Error('Waiting for the slug editor to close')
  })
}

function readPublishFooter() {
  const footer = document.querySelector(
    '[aria-label="PR を作成"] > div:last-child',
  )
  return {
    text: footer?.querySelector('span')?.textContent ?? null,
    buttons: [...(footer?.querySelectorAll('button') ?? [])].map(
      ({ textContent }) => textContent,
    ),
  }
}

function readDestinationState() {
  return {
    selectedDestination:
      document.querySelector('[aria-label="公開先"]')?.textContent ?? null,
    frontmatter:
      document.querySelector<HTMLTextAreaElement>('textarea')?.value ?? null,
    unavailableMessage:
      [...document.querySelectorAll('[role="status"]')]
        .map(({ textContent }) => textContent)
        .find((value) => value.includes('保存済みの公開先')) ?? null,
    showDiffDisabled: isButtonDisabled('差分を見る') ?? null,
    canCreatePullRequest: hasButton('PR を作成'),
    settingsUpdates,
    requests,
  }
}

function readMdxConversionFailureState() {
  return {
    error: document.querySelector('[role="alert"]')?.textContent ?? null,
    diff: document.querySelector('[data-testid="text-diff"]') !== null,
    requests,
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 0, 15, 9, 5) })
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  requests = []
  getResponses = []
  postResponses = []
  settingsUpdates = []
  pendingGetResponse = undefined
  settingsUpdateError = undefined
  setArticleState = undefined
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
      const response =
        method === 'GET'
          ? (getResponses.shift() ?? {
              status: 200,
              payload: {
                path: 'posts/sample-post.md',
                content: 'Old body',
                sha: 'base-sha',
                published: null,
              },
            })
          : (postResponses.shift() ?? {
              status: 200,
              payload: { url: 'https://github.com/example/site/pull/12' },
            })
      if (method === 'GET' && pendingGetResponse !== undefined) {
        const responsePromise = pendingGetResponse
        pendingGetResponse = undefined
        return responsePromise
      }
      return Promise.resolve(
        Response.json(response.payload, { status: response.status }),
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
  it('shows where the article will be published before any diff is requested', () => {
    renderPublish()

    expect(readPublishSummary()).toEqual({
      facts: destinationFacts,
      resolvedPath: '→ posts/sample-post.md',
      diffSize: null,
    })
  })

  it('shows the saved slug and saves a replacement only when confirmed', async () => {
    renderPublish()
    const savedState = readSlugState()
    await openSlugEditor()
    await fillTextbox('slug', 'changed-post')
    const editingState = readSlugState()
    await pressKey('{Enter}')
    await vi.waitFor(() => {
      if (readSlugState().displayValue !== 'changed-post')
        throw new Error('Waiting for the saved slug to update')
    })

    expect(
      readSlugStateSequence(savedState, editingState, readSlugState()),
    ).toEqual([
      {
        input: null,
        inputFocused: false,
        inputBorderColor: null,
        displayValue: 'sample-post',
        slugError: null,
        dateError: null,
        dateInputInvalid: 'false',
        path: '→ posts/sample-post.md',
        showDiffDisabled: false,
        publishDisabled: null,
        settingsUpdates: [],
      },
      {
        input: 'changed-post',
        inputFocused: true,
        inputBorderColor: 'rgb(250, 250, 250)',
        displayValue: null,
        slugError: null,
        dateError: null,
        dateInputInvalid: 'false',
        path: null,
        showDiffDisabled: true,
        publishDisabled: null,
        settingsUpdates: [],
      },
      {
        input: null,
        inputFocused: false,
        inputBorderColor: null,
        displayValue: 'changed-post',
        slugError: null,
        dateError: null,
        dateInputInvalid: 'false',
        path: '→ posts/changed-post.md',
        showDiffDisabled: false,
        publishDisabled: null,
        settingsUpdates: [
          {
            id: 'article-one',
            settings: { exportSlug: 'changed-post' },
          },
        ],
      },
    ])
  })

  it('opens an unset slug without focusing it and explains what is missing', () => {
    renderPublish({ exportSlug: '' })

    expect(readSlugState()).toEqual({
      input: '',
      inputFocused: false,
      inputBorderColor: 'rgb(42, 42, 42)',
      displayValue: null,
      slugError: '! slug が未設定です。決めると PR を作れます。',
      dateError: null,
      dateInputInvalid: 'false',
      path: null,
      showDiffDisabled: true,
      publishDisabled: null,
      settingsUpdates: [],
    })
  })

  it('clears a saved slug when empty is confirmed and keeps the editor open', async () => {
    renderPublish()
    await openSlugEditor()
    await fillTextbox('slug', '')
    await pressKey('{Enter}')

    expect(readSlugState()).toEqual({
      input: '',
      inputFocused: true,
      inputBorderColor: 'rgb(250, 250, 250)',
      displayValue: null,
      slugError: '! slug が未設定です。決めると PR を作れます。',
      dateError: null,
      dateInputInvalid: 'false',
      path: null,
      showDiffDisabled: true,
      publishDisabled: null,
      settingsUpdates: [
        {
          id: 'article-one',
          settings: { exportSlug: undefined },
        },
      ],
    })
  })

  it('can save the starting slug again after clearing it', async () => {
    renderPublish()
    await openSlugEditor()
    await fillTextbox('slug', '')
    await pressKey('{Enter}')
    await fillTextbox('slug', 'sample-post')
    await pressKey('{Enter}')
    await vi.waitFor(() => {
      if (readSlugState().displayValue !== 'sample-post')
        throw new Error('Waiting for the slug to be restored')
    })

    expect(readSlugState()).toEqual({
      input: null,
      inputFocused: false,
      inputBorderColor: null,
      displayValue: 'sample-post',
      slugError: null,
      dateError: null,
      dateInputInvalid: 'false',
      path: '→ posts/sample-post.md',
      showDiffDisabled: false,
      publishDisabled: null,
      settingsUpdates: [
        { id: 'article-one', settings: { exportSlug: undefined } },
        { id: 'article-one', settings: { exportSlug: 'sample-post' } },
      ],
    })
  })

  it('keeps an unset slug open and empty when Escape is pressed', async () => {
    renderPublish({ exportSlug: '' })
    await fillTextbox('slug', 'temporary-post')
    await pressKey('{Escape}')

    expect(readSlugState()).toEqual({
      input: '',
      inputFocused: true,
      inputBorderColor: 'rgb(250, 250, 250)',
      displayValue: null,
      slugError: '! slug が未設定です。決めると PR を作れます。',
      dateError: null,
      dateInputInvalid: 'false',
      path: null,
      showDiffDisabled: true,
      publishDisabled: null,
      settingsUpdates: [],
    })
  })

  it('keeps invalid input open until it is corrected', async () => {
    renderPublish()
    await openSlugEditor()
    await fillTextbox('slug', 'sample post')
    const invalidState = readSlugState()
    await pressKey('{Enter}')
    const afterInvalidConfirm = readSlugState()
    await fillTextbox('slug', 'corrected-post')
    await pressKey('{Enter}')
    await vi.waitFor(() => {
      if (readSlugState().displayValue !== 'corrected-post')
        throw new Error('Waiting for the corrected slug to save')
    })

    expect(
      readSlugStateSequence(invalidState, afterInvalidConfirm, readSlugState()),
    ).toEqual([
      {
        input: 'sample post',
        inputFocused: true,
        inputBorderColor: 'rgb(239, 68, 68)',
        displayValue: null,
        slugError:
          '! 英数字と . _ - だけを使えます。先頭は英数字にしてください。',
        dateError: null,
        dateInputInvalid: 'false',
        path: null,
        showDiffDisabled: true,
        publishDisabled: null,
        settingsUpdates: [],
      },
      {
        input: 'sample post',
        inputFocused: true,
        inputBorderColor: 'rgb(239, 68, 68)',
        displayValue: null,
        slugError:
          '! 英数字と . _ - だけを使えます。先頭は英数字にしてください。',
        dateError: null,
        dateInputInvalid: 'false',
        path: null,
        showDiffDisabled: true,
        publishDisabled: null,
        settingsUpdates: [],
      },
      {
        input: null,
        inputFocused: false,
        inputBorderColor: null,
        displayValue: 'corrected-post',
        slugError: null,
        dateError: null,
        dateInputInvalid: 'false',
        path: '→ posts/corrected-post.md',
        showDiffDisabled: false,
        publishDisabled: null,
        settingsUpdates: [
          {
            id: 'article-one',
            settings: { exportSlug: 'corrected-post' },
          },
        ],
      },
    ])
  })

  it('cancels an edit without changing the saved slug', async () => {
    renderPublish()
    await openSlugEditor()
    await fillTextbox('slug', 'discarded-post')
    await pressKey('{Escape}')

    expect(readSlugState()).toEqual({
      input: null,
      inputFocused: false,
      inputBorderColor: null,
      displayValue: 'sample-post',
      slugError: null,
      dateError: null,
      dateInputInvalid: 'false',
      path: '→ posts/sample-post.md',
      showDiffDisabled: false,
      publishDisabled: null,
      settingsUpdates: [],
    })
  })

  it('commits a valid slug when the field loses focus', async () => {
    renderPublish()
    await openSlugEditor()
    await fillTextbox('slug', 'blurred-post')
    await act(async () => {
      await page.getByRole('textbox', { name: 'frontmatter' }).click()
    })
    await vi.waitFor(() => {
      if (readSlugState().displayValue !== 'blurred-post')
        throw new Error('Waiting for the blurred slug to save')
    })

    expect(readSlugState()).toEqual({
      input: null,
      inputFocused: false,
      inputBorderColor: null,
      displayValue: 'blurred-post',
      slugError: null,
      dateError: null,
      dateInputInvalid: 'false',
      path: '→ posts/blurred-post.md',
      showDiffDisabled: false,
      publishDisabled: null,
      settingsUpdates: [
        {
          id: 'article-one',
          settings: { exportSlug: 'blurred-post' },
        },
      ],
    })
  })

  it('ignores Enter while IME composition is ending', async () => {
    renderPublish()
    await openSlugEditor()
    await fillTextbox('slug', 'composed-post')
    act(() => {
      document
        .querySelector<HTMLInputElement>('input[aria-label="slug"]')
        ?.dispatchEvent(
          new KeyboardEvent('keydown', {
            bubbles: true,
            isComposing: true,
            key: 'Enter',
          }),
        )
    })
    const composingState = readSlugState()
    await pressKey('{Enter}')
    await vi.waitFor(() => {
      if (readSlugState().displayValue !== 'composed-post')
        throw new Error('Waiting for the composed slug to save')
    })

    expect(readSlugStateSequence(composingState, readSlugState())).toEqual([
      {
        input: 'composed-post',
        inputFocused: true,
        inputBorderColor: 'rgb(250, 250, 250)',
        displayValue: null,
        slugError: null,
        dateError: null,
        dateInputInvalid: 'false',
        path: null,
        showDiffDisabled: true,
        publishDisabled: null,
        settingsUpdates: [],
      },
      {
        input: null,
        inputFocused: false,
        inputBorderColor: null,
        displayValue: 'composed-post',
        slugError: null,
        dateError: null,
        dateInputInvalid: 'false',
        path: '→ posts/composed-post.md',
        showDiffDisabled: false,
        publishDisabled: null,
        settingsUpdates: [
          {
            id: 'article-one',
            settings: { exportSlug: 'composed-post' },
          },
        ],
      },
    ])
  })

  it('disables diff and publish actions while the slug editor is open', async () => {
    renderPublish()
    await clickAndWait('差分を見る', waitForDiff)
    await openSlugEditor()
    const editingState = readSlugState()
    await pressKey('{Escape}')

    expect(readSlugStateSequence(editingState, readSlugState())).toEqual([
      {
        input: 'sample-post',
        inputFocused: true,
        inputBorderColor: 'rgb(250, 250, 250)',
        displayValue: null,
        slugError: null,
        dateError: null,
        dateInputInvalid: 'false',
        path: null,
        showDiffDisabled: true,
        publishDisabled: true,
        settingsUpdates: [],
      },
      {
        input: null,
        inputFocused: false,
        inputBorderColor: null,
        displayValue: 'sample-post',
        slugError: null,
        dateError: null,
        dateInputInvalid: 'false',
        path: '→ posts/sample-post.md',
        showDiffDisabled: false,
        publishDisabled: false,
        settingsUpdates: [],
      },
    ])
  })

  it('shows invalid saved slugs below their value', () => {
    renderPublish({ exportSlug: 'sample post' })

    expect(readSlugState()).toEqual({
      input: null,
      inputFocused: false,
      inputBorderColor: null,
      displayValue: 'sample post',
      slugError:
        '! 英数字と . _ - だけを使えます。先頭は英数字にしてください。',
      dateError: null,
      dateInputInvalid: 'false',
      path: null,
      showDiffDisabled: true,
      publishDisabled: null,
      settingsUpdates: [],
    })
  })

  it('shows a missing date below frontmatter for a date-based path', () => {
    const datedDestination: ExportDestination = {
      ...destination,
      path_template: 'posts/{date}-{slug}.md',
    }
    renderPublish(
      { exportFrontmatter: 'title: "Sample article"' },
      { destinations: [datedDestination] },
    )

    expect(readSlugState()).toEqual({
      input: null,
      inputFocused: false,
      inputBorderColor: null,
      displayValue: 'sample-post',
      slugError: null,
      dateError:
        '! date を 2026-11-06 の形にしてください。パスの日付に使います。',
      dateInputInvalid: 'true',
      path: null,
      showDiffDisabled: true,
      publishDisabled: null,
      settingsUpdates: [],
    })
  })

  it('shows title guidance before a date error without changing the field label', () => {
    renderPublish(
      {},
      {
        article: articleWithoutFrontmatter(),
        destinations: [
          {
            ...destination,
            path_template: 'posts/{date}-{slug}.md',
            frontmatter_template: 'title: {{ title }}',
          },
        ],
      },
    )

    expect(readFrontmatterAccessibilityState()).toEqual({
      label: 'frontmatter',
      description:
        '{{ title }} は、書き出すときに記事のタイトルに変わります。 ! date を 2026-11-06 の形にしてください。パスの日付に使います。',
    })
  })

  it('keeps template markers visible while showing their export guidance', () => {
    renderPublish(
      {},
      {
        article: articleWithoutFrontmatter(),
      },
    )

    expect(readFrontmatterTemplateState()).toEqual({
      destination: {
        selectedDestination: 'sample-site',
        frontmatter: 'title: {{ title }}\ndate: {{ date }}',
        unavailableMessage: null,
        showDiffDisabled: false,
        canCreatePullRequest: false,
        settingsUpdates: [],
        requests: [],
      },
      frontmatter: {
        label: 'frontmatter',
        description:
          '{{ title }} と {{ date }} は、書き出すときに記事のタイトルと日付に変わります。',
      },
    })
  })

  it('shows both template names when only the date marker is present', () => {
    renderPublish({
      exportFrontmatter: 'title: "Manual title"\ndate: {{ date }}',
    })

    expect(readFrontmatterAccessibilityState()).toEqual({
      label: 'frontmatter',
      description:
        '{{ title }} と {{ date }} は、書き出すときに記事のタイトルと日付に変わります。',
    })
  })

  it.each([
    ['frontmatter without markers', 'title: "Manual title"'],
    ['frontmatter with a list item marker', '- title: {{ title }}'],
  ] as const)(
    'hides template guidance for %s',
    (_scenario, exportFrontmatter) => {
      renderPublish({ exportFrontmatter })

      expect(readFrontmatterAccessibilityState()).toEqual({
        label: 'frontmatter',
        description: null,
      })
    },
  )

  it('does not show a date issue for a date-free path', () => {
    renderPublish({ exportFrontmatter: 'title: "Sample article"' })

    expect(readSlugState()).toEqual({
      input: null,
      inputFocused: false,
      inputBorderColor: null,
      displayValue: 'sample-post',
      slugError: null,
      dateError: null,
      dateInputInvalid: 'false',
      path: '→ posts/sample-post.md',
      showDiffDisabled: false,
      publishDisabled: null,
      settingsUpdates: [],
    })
  })

  it('does not require frontmatter date when the slug has its own date prefix', () => {
    renderPublish(
      {
        exportSlug: '2031-04-07-sample-post',
        exportFrontmatter: 'title: "Sample article"',
      },
      {
        destinations: [
          { ...destination, path_template: 'posts/{date}-{slug}.md' },
        ],
      },
    )

    expect(readSlugState()).toEqual({
      input: null,
      inputFocused: false,
      inputBorderColor: null,
      displayValue: '2031-04-07-sample-post',
      slugError: null,
      dateError: null,
      dateInputInvalid: 'false',
      path: '→ posts/2031-04-07-sample-post.md',
      showDiffDisabled: false,
      publishDisabled: null,
      settingsUpdates: [],
    })
  })

  it('shows a remote slug update instead of a stale container copy', () => {
    const rerender = renderPublish()
    rerender({ ...article, exportSlug: 'remote-post' })

    expect(readSlugState()).toEqual({
      input: null,
      inputFocused: false,
      inputBorderColor: null,
      displayValue: 'remote-post',
      slugError: null,
      dateError: null,
      dateInputInvalid: 'false',
      path: '→ posts/remote-post.md',
      showDiffDisabled: false,
      publishDisabled: null,
      settingsUpdates: [],
    })
  })

  it('syncs a remote slug update into an untouched open editor', async () => {
    const rerender = renderPublish()
    await openSlugEditor()
    rerender({ ...article, exportSlug: 'remote-post' })
    await act(async () => {
      await page.getByRole('textbox', { name: 'frontmatter' }).click()
    })

    expect(readSlugState()).toEqual({
      input: null,
      inputFocused: false,
      inputBorderColor: null,
      displayValue: 'remote-post',
      slugError: null,
      dateError: null,
      dateInputInvalid: 'false',
      path: '→ posts/remote-post.md',
      showDiffDisabled: false,
      publishDisabled: null,
      settingsUpdates: [],
    })
  })

  it('keeps a focused slug editor open when a remote update arrives', async () => {
    const rerender = renderPublish()
    await openSlugEditor()
    rerender({ ...article, exportSlug: 'remote-post' })

    expect(readSlugState()).toEqual({
      input: 'remote-post',
      inputFocused: true,
      inputBorderColor: 'rgb(250, 250, 250)',
      displayValue: null,
      slugError: null,
      dateError: null,
      dateInputInvalid: 'false',
      path: null,
      showDiffDisabled: true,
      publishDisabled: null,
      settingsUpdates: [],
    })
  })

  it('shows a remote slug in display mode when the unset editor was untouched', () => {
    const rerender = renderPublish({ exportSlug: '' })
    rerender({ ...article, exportSlug: 'remote-post' })

    expect(readSlugState()).toEqual({
      input: null,
      inputFocused: false,
      inputBorderColor: null,
      displayValue: 'remote-post',
      slugError: null,
      dateError: null,
      dateInputInvalid: 'false',
      path: '→ posts/remote-post.md',
      showDiffDisabled: false,
      publishDisabled: null,
      settingsUpdates: [],
    })
  })

  it.each([
    ['a saved slug', 'sample-post', 'edited-post', 'sample-post'],
    ['an unset slug', '', 'temporary-post', ''],
  ] as const)(
    'keeps the remote value when editing %s back to its starting value',
    async (_scenario, initialSlug, typedSlug, restoredSlug) => {
      const rerender = renderPublish({ exportSlug: initialSlug })
      if (initialSlug === '') {
        await act(async () => {
          await page.getByRole('textbox', { name: 'slug' }).click()
        })
      } else {
        await openSlugEditor()
      }
      await fillTextbox('slug', typedSlug)
      rerender({ ...article, exportSlug: 'remote-post' })
      await fillTextbox('slug', restoredSlug)
      await act(async () => {
        await page.getByRole('textbox', { name: 'frontmatter' }).click()
      })

      expect(readSlugState()).toEqual({
        input: null,
        inputFocused: false,
        inputBorderColor: null,
        displayValue: 'remote-post',
        slugError: null,
        dateError: null,
        dateInputInvalid: 'false',
        path: '→ posts/remote-post.md',
        showDiffDisabled: false,
        publishDisabled: null,
        settingsUpdates: [],
      })
    },
  )

  it('opens an empty editor when a remote update unsets the slug', () => {
    const rerender = renderPublish()
    rerender({ ...article, exportSlug: '' })

    expect(readSlugState()).toEqual({
      input: '',
      inputFocused: false,
      inputBorderColor: 'rgb(42, 42, 42)',
      displayValue: null,
      slugError: '! slug が未設定です。決めると PR を作れます。',
      dateError: null,
      dateInputInvalid: 'false',
      path: null,
      showDiffDisabled: true,
      publishDisabled: null,
      settingsUpdates: [],
    })
  })

  it('saves the starting slug again after a remote update unsets it', async () => {
    const rerender = renderPublish()
    rerender({ ...article, exportSlug: '' })
    await fillTextbox('slug', 'sample-post')
    await pressKey('{Enter}')
    await vi.waitFor(() => {
      if (readSlugState().displayValue !== 'sample-post')
        throw new Error('Waiting for the slug to be restored')
    })

    expect(readSlugState()).toEqual({
      input: null,
      inputFocused: false,
      inputBorderColor: null,
      displayValue: 'sample-post',
      slugError: null,
      dateError: null,
      dateInputInvalid: 'false',
      path: '→ posts/sample-post.md',
      showDiffDisabled: false,
      publishDisabled: null,
      settingsUpdates: [
        { id: 'article-one', settings: { exportSlug: 'sample-post' } },
      ],
    })
  })

  it('clears a cancelled draft when a remote update unsets the slug', async () => {
    const rerender = renderPublish()
    await openSlugEditor()
    await fillTextbox('slug', 'discarded-post')
    await pressKey('{Escape}')
    rerender({ ...article, exportSlug: '' })

    expect(readSlugState()).toEqual({
      input: '',
      inputFocused: false,
      inputBorderColor: 'rgb(42, 42, 42)',
      displayValue: null,
      slugError: '! slug が未設定です。決めると PR を作れます。',
      dateError: null,
      dateInputInvalid: 'false',
      path: null,
      showDiffDisabled: true,
      publishDisabled: null,
      settingsUpdates: [],
    })
  })

  it('keeps an edited draft when a remote slug update arrives', async () => {
    const rerender = renderPublish()
    await openSlugEditor()
    await fillTextbox('slug', 'typed-post')
    rerender({ ...article, exportSlug: 'remote-post' })

    expect(readSlugState()).toEqual({
      input: 'typed-post',
      inputFocused: true,
      inputBorderColor: 'rgb(250, 250, 250)',
      displayValue: null,
      slugError: null,
      dateError: null,
      dateInputInvalid: 'false',
      path: null,
      showDiffDisabled: true,
      publishDisabled: null,
      settingsUpdates: [],
    })
  })

  it('keeps a remote unset slug when an edited draft returns to its starting value', async () => {
    const rerender = renderPublish()
    await openSlugEditor()
    await fillTextbox('slug', 'typed-post')
    rerender({ ...article, exportSlug: '' })
    await fillTextbox('slug', 'sample-post')
    await pressKey('{Enter}')

    expect(readSlugState()).toEqual({
      input: '',
      inputFocused: true,
      inputBorderColor: 'rgb(250, 250, 250)',
      displayValue: null,
      slugError: '! slug が未設定です。決めると PR を作れます。',
      dateError: null,
      dateInputInvalid: 'false',
      path: null,
      showDiffDisabled: true,
      publishDisabled: null,
      settingsUpdates: [],
    })
  })

  it('saves the starting slug when it is entered again after being discarded', async () => {
    const rerender = renderPublish()
    await openSlugEditor()
    await fillTextbox('slug', 'typed-post')
    rerender({ ...article, exportSlug: '' })
    await fillTextbox('slug', 'sample-post')
    await pressKey('{Enter}')
    await fillTextbox('slug', 'sample-post')
    await pressKey('{Enter}')
    await vi.waitFor(() => {
      if (readSlugState().displayValue !== 'sample-post')
        throw new Error('Waiting for the slug to be saved again')
    })

    expect(readSlugState()).toEqual({
      input: null,
      inputFocused: false,
      inputBorderColor: null,
      displayValue: 'sample-post',
      slugError: null,
      dateError: null,
      dateInputInvalid: 'false',
      path: '→ posts/sample-post.md',
      showDiffDisabled: false,
      publishDisabled: null,
      settingsUpdates: [
        { id: 'article-one', settings: { exportSlug: 'sample-post' } },
      ],
    })
  })

  it('saves the previous slug after syncing an untouched editor', async () => {
    const rerender = renderPublish()
    await openSlugEditor()
    rerender({ ...article, exportSlug: 'remote-post' })
    await fillTextbox('slug', 'sample-post')
    await pressKey('{Enter}')
    await vi.waitFor(() => {
      if (readSlugState().displayValue !== 'sample-post')
        throw new Error('Waiting for the previous slug to be saved')
    })

    expect(readSlugState()).toEqual({
      input: null,
      inputFocused: false,
      inputBorderColor: null,
      displayValue: 'sample-post',
      slugError: null,
      dateError: null,
      dateInputInvalid: 'false',
      path: '→ posts/sample-post.md',
      showDiffDisabled: false,
      publishDisabled: null,
      settingsUpdates: [
        { id: 'article-one', settings: { exportSlug: 'sample-post' } },
      ],
    })
  })

  it('closes a freshly saved slug editor without stale focus after remote updates', async () => {
    const rerender = renderPublish({ exportSlug: '' })
    await fillTextbox('slug', 'sample-post')
    await pressKey('{Enter}')
    await vi.waitFor(() => {
      if (readSlugState().displayValue !== 'sample-post')
        throw new Error('Waiting for the new slug to be saved')
    })
    rerender({ ...article, exportSlug: '' })
    const afterRemoteClear = readSlugState()
    rerender({ ...article, exportSlug: 'remote-post' })
    await vi.waitFor(() => {
      if (readSlugState().displayValue !== 'remote-post')
        throw new Error('Waiting for the remote slug to appear')
    })

    expect(readSlugStateSequence(afterRemoteClear, readSlugState())).toEqual([
      {
        input: '',
        inputFocused: false,
        inputBorderColor: 'rgb(42, 42, 42)',
        displayValue: null,
        slugError: '! slug が未設定です。決めると PR を作れます。',
        dateError: null,
        dateInputInvalid: 'false',
        path: null,
        showDiffDisabled: true,
        publishDisabled: null,
        settingsUpdates: [
          { id: 'article-one', settings: { exportSlug: 'sample-post' } },
        ],
      },
      {
        input: null,
        inputFocused: false,
        inputBorderColor: null,
        displayValue: 'remote-post',
        slugError: null,
        dateError: null,
        dateInputInvalid: 'false',
        path: '→ posts/remote-post.md',
        showDiffDisabled: false,
        publishDisabled: null,
        settingsUpdates: [
          { id: 'article-one', settings: { exportSlug: 'sample-post' } },
        ],
      },
    ])
  })

  it('uses the visible date-prefixed path for diff and publish requests', async () => {
    const datedDestination: ExportDestination = {
      ...destination,
      path_template: 'posts/{date}-{slug}.md',
    }
    renderPublish(
      {
        exportSlug: '2031-04-07-sample-post',
        exportFrontmatter: 'title: "Sample article"\ndate: 2030-12-31',
      },
      { destinations: [datedDestination] },
    )
    getResponses.push({
      status: 200,
      payload: { path: null, content: null, sha: null, published: null },
    })

    expect(readPublishSummary()).toEqual({
      facts: [
        'リポジトリexample/site',
        '取り込み先main',
        'パスposts/{date}-{slug}.md',
        '形式Markdown',
      ],
      resolvedPath: '→ posts/2031-04-07-sample-post.md',
      diffSize: null,
    })

    await clickAndWait('差分を見る', waitForDiff)
    const diffContents = readDiffContents()
    await clickAndWait('PR を作成', waitForPublishedLink)
    const publishedHref = document.querySelector('a')?.getAttribute('href')

    expect(readPublishedState(diffContents, publishedHref)).toEqual({
      diffContents: [
        '',
        "---\ntitle: 'Sample article'\ndate: 2030-12-31\n---\n\n# Sample body",
      ],
      publishedHref: 'https://github.com/example/site/pull/12',
      settingsUpdates: [
        {
          id: 'article-one',
          settings: {
            exportFrontmatter: 'title: "Sample article"\ndate: 2030-12-31',
          },
        },
      ],
      requests: [
        {
          method: 'GET',
          url: '/api/export/sample-site/articles/article-one?slug=sample-post&date=2031-04-07',
          body: null,
        },
        {
          method: 'POST',
          url: '/api/export/sample-site/articles/article-one',
          body: {
            date: '2031-04-07',
            slug: 'sample-post',
            content:
              "---\ntitle: 'Sample article'\ndate: 2030-12-31\n---\n\n# Sample body",
            sha: null,
          },
        },
      ],
    })
  })

  it.each([
    [
      'missing frontmatter date',
      {
        exportSlug: 'sample-post',
        exportFrontmatter: 'title: "Sample article"',
      },
    ],
    [
      'empty slug after the date prefix',
      {
        exportSlug: '2031-04-07-',
        exportFrontmatter: 'title: "Sample article"\ndate: 2030-12-31',
      },
    ],
    [
      'invalid slug after the date prefix',
      {
        exportSlug: '2031-04-07-_sample-post',
        exportFrontmatter: 'title: "Sample article"\ndate: 2030-12-31',
      },
    ],
  ])('hides and disables the target for %s', (_name, settings) => {
    renderPublish(settings, {
      destinations: [
        { ...destination, path_template: 'posts/{date}-{slug}.md' },
      ],
    })

    expect(readPublishSummary()).toEqual({
      facts: [
        'リポジトリexample/site',
        '取り込み先main',
        'パスposts/{date}-{slug}.md',
        '形式Markdown',
      ],
      resolvedPath: null,
      diffSize: null,
    })
    expect(readInvalidSlugState(isButtonDisabled('差分を見る'))).toEqual({
      disabled: true,
      requests: [],
    })
  })

  it.each([
    ['an empty slug', ''],
    ['an invalid slug', 'not a slug'],
  ])('leaves out the resolved path for %s', (_name, exportSlug) => {
    renderPublish({ exportSlug })

    expect(readPublishSummary()).toEqual({
      facts: destinationFacts,
      resolvedPath: null,
      diffSize: null,
    })
  })

  it('shows the changed line counts and when the destination was read', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 0, 15, 9, 5) })
    renderPublish({}, { body: 'New line' })
    getResponses.push({
      status: 200,
      payload: {
        path: 'posts/sample-post.md',
        content:
          "---\ntitle: 'Sample article'\ndate: '2026-01-15'\n---\n\nOld line",
        sha: 'base-sha',
        published: null,
      },
    })

    await clickAndWait('差分を見る', waitForDiff)

    expect(readPublishSummary()).toEqual({
      facts: destinationFacts,
      resolvedPath: '→ posts/sample-post.md',
      diffSize: '+1 −1 · 取得 09:05',
    })
  })

  it('offers to add to an open pull request and rereads its state afterwards', async () => {
    reloadPulls.mockClear()
    renderPublish(
      {},
      {
        pull: {
          article_id: article.id,
          number: 14,
          state: 'open',
          url: 'https://github.com/example/site/pull/14',
          published: false,
        },
      },
    )
    await clickAndWait('差分を見る', waitForDiff)
    const beforePublish = readPublishFooter()
    await clickAndWait('PR #14 に追加する', waitForPublishedLink)
    const readOutput = () => ({
      beforePublish,
      afterPublish: readPublishFooter(),
      reloads: reloadPulls.mock.calls.length,
    })

    expect(readOutput()).toEqual({
      beforePublish: {
        text: 'open な PR #14 があるので、そこにコミットを追加します。差分の確認後に公開先が変わっていたら、差分の確認からやり直します。',
        buttons: ['差分を見る', 'PR #14 に追加する'],
      },
      afterPublish: {
        text: 'PR に反映しました。 PR を開く',
        buttons: ['差分を見る'],
      },
      reloads: 1,
    })
  })

  it('offers a new pull request when the last one is already merged', async () => {
    renderPublish(
      {},
      {
        pull: {
          article_id: article.id,
          number: 11,
          state: 'merged',
          url: 'https://github.com/example/site/pull/11',
          published: true,
        },
      },
    )
    await clickAndWait('差分を見る', waitForDiff)

    expect(readPublishFooter()).toEqual({
      text: '差分の確認後に公開先が変わっていたら、差分の確認からやり直します。',
      buttons: ['差分を見る', 'PR を作成'],
    })
  })

  it('saves and posts the exact content shown in the diff', async () => {
    renderPublish(
      {},
      {
        article: articleWithoutFrontmatter({ title: 'Current title' }),
      },
    )
    await clickAndWait('差分を見る', waitForDiff)
    const diffContents = readDiffContents()
    await clickAndWait('PR を作成', waitForPublishedLink)
    const publishedHref = document.querySelector('a')?.getAttribute('href')

    expect(readPublishedState(diffContents, publishedHref)).toEqual({
      diffContents: [
        'Old body',
        "---\ntitle: 'Current title'\ndate: '2026-01-15'\n---\n\n# Sample body",
      ],
      publishedHref: 'https://github.com/example/site/pull/12',
      settingsUpdates: [
        {
          id: 'article-one',
          settings: {
            exportFrontmatter: 'title: {{ title }}\ndate: "2026-01-15"',
          },
        },
      ],
      requests: [
        {
          method: 'GET',
          url: '/api/export/sample-site/articles/article-one?slug=sample-post',
          body: null,
        },
        {
          method: 'POST',
          url: '/api/export/sample-site/articles/article-one',
          body: {
            slug: 'sample-post',
            content:
              "---\ntitle: 'Current title'\ndate: '2026-01-15'\n---\n\n# Sample body",
            sha: 'base-sha',
          },
        },
      ],
    })
  })

  it('keeps the published date while following title and destination changes', async () => {
    const otherDestination: ExportDestination = {
      id: 'another-site',
      repository: 'example/another-site',
      base_branch: 'main',
      path_template: 'posts/{slug}.md',
      article_url_template: null,
      format: 'markdown',
      frontmatter_template: 'title: {{ title }}',
      frontmatter_fields: [],
    }
    const rerender = renderPublish(
      {},
      {
        article: articleWithoutFrontmatter({ title: 'Current title' }),
        destinations: [...destinations, otherDestination],
      },
    )
    await clickAndWait('差分を見る', waitForDiff)
    await clickAndWait('PR を作成', waitForPublishedLink)
    vi.setSystemTime(new Date(2026, 0, 16, 9, 5))
    rerender({
      ...article,
      title: 'Later title',
      exportFrontmatter: 'title: {{ title }}\ndate: "2026-01-15"',
    })
    await selectDestination('another-site')

    expect(readDestinationState()).toEqual({
      selectedDestination: 'another-site',
      frontmatter: 'title: {{ title }}\ndate: "2026-01-15"',
      unavailableMessage: null,
      showDiffDisabled: false,
      canCreatePullRequest: false,
      settingsUpdates: [
        {
          id: 'article-one',
          settings: {
            exportFrontmatter: 'title: {{ title }}\ndate: "2026-01-15"',
          },
        },
        {
          id: 'article-one',
          settings: { exportDestinationId: 'another-site' },
        },
      ],
      requests: [
        {
          method: 'GET',
          url: '/api/export/sample-site/articles/article-one?slug=sample-post',
          body: null,
        },
        {
          method: 'POST',
          url: '/api/export/sample-site/articles/article-one',
          body: {
            slug: 'sample-post',
            content:
              "---\ntitle: 'Current title'\ndate: '2026-01-15'\n---\n\n# Sample body",
            sha: 'base-sha',
          },
        },
      ],
    })
  })

  it('publishes the updated title after taking a new diff', async () => {
    const rerender = renderPublish(
      {},
      {
        article: articleWithoutFrontmatter({ title: 'Original title' }),
      },
    )
    await clickAndWait('差分を見る', waitForDiff)
    await clickAndWait('PR を作成', waitForPublishedLink)
    vi.setSystemTime(new Date(2026, 0, 16, 9, 5))
    rerender({
      ...article,
      title: 'Revised title',
      exportFrontmatter: 'title: {{ title }}\ndate: "2026-01-15"',
    })
    await waitForFrontmatter(
      'title: {{ title }}\ndate: "2026-01-15"',
      'Waiting for the saved title template to remain visible',
    )

    await clickAndWait('差分を見る', waitForDiff)
    const diffContents = readDiffContents()
    await clickAndWait('PR を作成', async () => {
      await vi.waitFor(() => {
        if (requests.filter(({ method }) => method === 'POST').length !== 2)
          throw new Error('Waiting for the updated pull request')
      })
    })
    const publishedHref = document.querySelector('a')?.getAttribute('href')

    expect(readPublishedState(diffContents, publishedHref)).toEqual({
      diffContents: [
        'Old body',
        "---\ntitle: 'Revised title'\ndate: '2026-01-15'\n---\n\n# Sample body",
      ],
      publishedHref: 'https://github.com/example/site/pull/12',
      settingsUpdates: [
        {
          id: 'article-one',
          settings: {
            exportFrontmatter: 'title: {{ title }}\ndate: "2026-01-15"',
          },
        },
        {
          id: 'article-one',
          settings: {
            exportFrontmatter: 'title: {{ title }}\ndate: "2026-01-15"',
          },
        },
      ],
      requests: [
        {
          method: 'GET',
          url: '/api/export/sample-site/articles/article-one?slug=sample-post',
          body: null,
        },
        {
          method: 'POST',
          url: '/api/export/sample-site/articles/article-one',
          body: {
            slug: 'sample-post',
            content:
              "---\ntitle: 'Original title'\ndate: '2026-01-15'\n---\n\n# Sample body",
            sha: 'base-sha',
          },
        },
        {
          method: 'GET',
          url: '/api/export/sample-site/articles/article-one?slug=sample-post',
          body: null,
        },
        {
          method: 'POST',
          url: '/api/export/sample-site/articles/article-one',
          body: {
            slug: 'sample-post',
            content:
              "---\ntitle: 'Revised title'\ndate: '2026-01-15'\n---\n\n# Sample body",
            sha: 'base-sha',
          },
        },
      ],
    })
  })

  it('publishes a new file with a null sha', async () => {
    renderPublish()
    getResponses.push({
      status: 200,
      payload: { path: null, content: null, sha: null, published: null },
    })
    await clickAndWait('差分を見る', waitForDiff)
    const diffContents = readDiffContents()
    await clickAndWait('PR を作成', waitForPublishedLink)
    const publishedHref = document.querySelector('a')?.getAttribute('href')

    expect(readPublishedState(diffContents, publishedHref)).toEqual({
      diffContents: [
        '',
        "---\ntitle: 'Sample article'\ndate: '2026-01-15'\n---\n\n# Sample body",
      ],
      publishedHref: 'https://github.com/example/site/pull/12',
      settingsUpdates: [
        {
          id: 'article-one',
          settings: {
            exportFrontmatter: 'title: "Sample article"\ndate: "2026-01-15"',
          },
        },
      ],
      requests: [
        {
          method: 'GET',
          url: '/api/export/sample-site/articles/article-one?slug=sample-post',
          body: null,
        },
        {
          method: 'POST',
          url: '/api/export/sample-site/articles/article-one',
          body: {
            slug: 'sample-post',
            content:
              "---\ntitle: 'Sample article'\ndate: '2026-01-15'\n---\n\n# Sample body",
            sha: null,
          },
        },
      ],
    })
  })

  it('requires a new diff after the slug or article body changes', async () => {
    renderPublish()
    await clickAndWait('差分を見る', waitForDiff)
    await saveSlug('changed-post')
    const disabledAfterSlugChange = isButtonDisabled('PR を作成')
    await clickAndWait('差分を見る', waitForDiff)
    await fillTextbox('frontmatter', 'title: "Changed article"')
    const disabledAfterFrontmatterChange = isButtonDisabled('PR を作成')
    await clickAndWait('差分を見る', waitForDiff)
    act(() => doc?.getText('body').insert(0, 'Changed '))
    const disabledAfterBodyChange = isButtonDisabled('PR を作成')

    expect(
      readPublishActionState(
        disabledAfterSlugChange,
        disabledAfterFrontmatterChange,
        disabledAfterBodyChange,
      ),
    ).toEqual({
      disabledAfterSlugChange: true,
      disabledAfterFrontmatterChange: true,
      disabledAfterBodyChange: true,
      requests: [
        {
          method: 'GET',
          url: '/api/export/sample-site/articles/article-one?slug=sample-post',
          body: null,
        },
        {
          method: 'GET',
          url: '/api/export/sample-site/articles/article-one?slug=changed-post',
          body: null,
        },
        {
          method: 'GET',
          url: '/api/export/sample-site/articles/article-one?slug=changed-post',
          body: null,
        },
      ],
    })
  })

  it('requires a new diff after the publishing destination changes', async () => {
    const otherDestination: ExportDestination = {
      id: 'another-site',
      repository: 'example/another-site',
      base_branch: 'main',
      path_template: 'posts/{slug}.md',
      article_url_template: null,
      format: 'markdown',
      frontmatter_template: 'title: {{ title }}',
      frontmatter_fields: [],
    }
    renderPublish({}, { destinations: [...destinations, otherDestination] })
    await clickAndWait('差分を見る', waitForDiff)
    await act(async () => {
      await page.getByRole('combobox', { name: '公開先' }).click()
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
    })
    await vi.waitFor(() => {
      if (
        document
          .querySelector('[aria-label="公開先"]')
          ?.getAttribute('aria-expanded') !== 'true' ||
        !document.querySelector('[role="listbox"]') ||
        ![...document.querySelectorAll('[role="option"]')].some(
          (option) => option.textContent.trim() === 'another-site',
        )
      )
        throw new Error('Waiting for the publishing destination options')
    })
    await act(async () => {
      await page.getByRole('option', { name: 'another-site' }).click()
    })

    expect(readDestinationState()).toEqual({
      selectedDestination: 'another-site',
      frontmatter: 'title: "Sample article"\ndate: "2026-01-15"',
      unavailableMessage: null,
      showDiffDisabled: false,
      canCreatePullRequest: false,
      settingsUpdates: [
        {
          id: 'article-one',
          settings: { exportDestinationId: 'another-site' },
        },
      ],
      requests: [
        {
          method: 'GET',
          url: '/api/export/sample-site/articles/article-one?slug=sample-post',
          body: null,
        },
      ],
    })
  })

  it('regenerates unsaved frontmatter when the publishing destination changes', async () => {
    const otherDestination: ExportDestination = {
      id: 'another-site',
      repository: 'example/another-site',
      base_branch: 'main',
      path_template: 'posts/{slug}.md',
      article_url_template: null,
      format: 'markdown',
      frontmatter_template: 'title: {{ title }}',
      frontmatter_fields: [],
    }
    renderPublish(
      {},
      {
        article: articleWithoutFrontmatter(),
        destinations: [...destinations, otherDestination],
      },
    )
    await clickAndWait('差分を見る', waitForDiff)
    await selectDestination('another-site')

    expect(readDestinationState()).toEqual({
      selectedDestination: 'another-site',
      frontmatter: 'title: {{ title }}',
      unavailableMessage: null,
      showDiffDisabled: false,
      canCreatePullRequest: false,
      settingsUpdates: [
        {
          id: 'article-one',
          settings: { exportDestinationId: 'another-site' },
        },
      ],
      requests: [
        {
          method: 'GET',
          url: '/api/export/sample-site/articles/article-one?slug=sample-post',
          body: null,
        },
      ],
    })
  })

  it('auto-selects one destination without saving generated frontmatter', async () => {
    renderPublish(
      {},
      {
        article: {
          id: article.id,
          createdAt: article.createdAt,
          title: article.title,
          exportSlug: 'sample-post',
        },
        destinations,
      },
    )
    await vi.waitFor(() => {
      if (settingsUpdates.length === 0)
        throw new Error('Waiting for the initial export settings')
    })
    await saveSlug('revised-post')
    await fillTextbox('frontmatter', 'title: "Edited article"')

    expect(readDestinationState()).toEqual({
      selectedDestination: 'sample-site',
      frontmatter: 'title: "Edited article"',
      unavailableMessage: null,
      showDiffDisabled: false,
      canCreatePullRequest: false,
      settingsUpdates: [
        {
          id: 'article-one',
          settings: { exportDestinationId: 'sample-site' },
        },
        { id: 'article-one', settings: { exportSlug: 'revised-post' } },
        {
          id: 'article-one',
          settings: { exportFrontmatter: 'title: "Edited article"' },
        },
      ],
      requests: [],
    })
  })

  it('saves repeated title markers exactly as typed', async () => {
    const rerender = renderPublish(
      {},
      {
        article: articleWithoutFrontmatter(),
      },
    )
    const editedFrontmatter =
      'title: {{ title }}\nalias: {{ title }}\nquoted: "{{ title }}"'
    await fillTextbox('frontmatter', editedFrontmatter)
    rerender(articleWithoutFrontmatter({ title: 'Updated article' }))

    expect(readDestinationState()).toEqual({
      selectedDestination: 'sample-site',
      frontmatter: editedFrontmatter,
      unavailableMessage: null,
      showDiffDisabled: false,
      canCreatePullRequest: false,
      settingsUpdates: [
        {
          id: 'article-one',
          settings: { exportFrontmatter: editedFrontmatter },
        },
      ],
      requests: [],
    })
  })

  it('does not restore a removed title marker from a duplicate line', async () => {
    const rerender = renderPublish(
      {},
      {
        article: {
          ...article,
          exportFrontmatter: 'title: {{ title }}\ntitle: "Sample article"',
        },
      },
    )
    await fillTextbox('frontmatter', 'title: "Sample article"')
    rerender({
      ...article,
      title: 'Updated title',
      exportFrontmatter: 'title: "Sample article"',
    })

    expect(readDestinationState()).toEqual({
      selectedDestination: 'sample-site',
      frontmatter: 'title: "Sample article"',
      unavailableMessage: null,
      showDiffDisabled: false,
      canCreatePullRequest: false,
      settingsUpdates: [
        {
          id: 'article-one',
          settings: { exportFrontmatter: 'title: "Sample article"' },
        },
      ],
      requests: [],
    })
  })

  it('fixes a manually entered date marker to the date shown in the diff', async () => {
    renderPublish(
      {},
      {
        article: articleWithoutFrontmatter(),
      },
    )
    await fillTextbox(
      'frontmatter',
      'title: "Sample article"\ndate: {{ date }}',
    )
    await clickAndWait('差分を見る', waitForDiff)
    const diffContents = readDiffContents()
    vi.setSystemTime(new Date(2026, 0, 16, 9, 5))
    await clickAndWait('PR を作成', waitForPublishedLink)
    const publishedHref = document.querySelector('a')?.getAttribute('href')

    expect(readPublishedState(diffContents, publishedHref)).toEqual({
      diffContents: [
        'Old body',
        "---\ntitle: 'Sample article'\ndate: '2026-01-15'\n---\n\n# Sample body",
      ],
      publishedHref: 'https://github.com/example/site/pull/12',
      settingsUpdates: [
        {
          id: 'article-one',
          settings: {
            exportFrontmatter: 'title: "Sample article"\ndate: {{ date }}',
          },
        },
        {
          id: 'article-one',
          settings: {
            exportFrontmatter: 'title: "Sample article"\ndate: "2026-01-15"',
          },
        },
      ],
      requests: [
        {
          method: 'GET',
          url: '/api/export/sample-site/articles/article-one?slug=sample-post',
          body: null,
        },
        {
          method: 'POST',
          url: '/api/export/sample-site/articles/article-one',
          body: {
            slug: 'sample-post',
            content:
              "---\ntitle: 'Sample article'\ndate: '2026-01-15'\n---\n\n# Sample body",
            sha: 'base-sha',
          },
        },
      ],
    })
  })

  it('keeps the same diff retryable after a publish request fails', async () => {
    renderPublish(
      {},
      {
        article: articleWithoutFrontmatter({
          exportFrontmatter: 'title: {{ title }}\ndate: {{ date }}',
        }),
      },
    )
    await clickAndWait('差分を見る', waitForDiff)
    const diffContents = readDiffContents()
    postResponses.push({
      status: 500,
      payload: { error: 'Temporary failure' },
    })
    await clickAndWait('PR を作成', async () => {
      await vi.waitFor(() => {
        if (
          document.querySelector('[role="alert"]')?.textContent !==
          'PR を作成できませんでした: Temporary failure'
        )
          throw new Error('Waiting for the failed publish request')
      })
    })
    const failedState = readPublishRetryState()
    await clickAndWait('PR を作成', waitForPublishedLink)
    const publishedHref = document.querySelector('a')?.getAttribute('href')

    expect(
      readPublishRetryResult(failedState, diffContents, publishedHref),
    ).toEqual({
      failedState: {
        error: 'PR を作成できませんでした: Temporary failure',
        frontmatter: 'title: {{ title }}\ndate: "2026-01-15"',
        diffContents: [
          'Old body',
          "---\ntitle: 'Sample article'\ndate: '2026-01-15'\n---\n\n# Sample body",
        ],
        publishButtonDisabled: false,
        settingsUpdates: [
          {
            id: 'article-one',
            settings: {
              exportFrontmatter: 'title: {{ title }}\ndate: "2026-01-15"',
            },
          },
        ],
        requests: [
          {
            method: 'GET',
            url: '/api/export/sample-site/articles/article-one?slug=sample-post',
            body: null,
          },
          {
            method: 'POST',
            url: '/api/export/sample-site/articles/article-one',
            body: {
              slug: 'sample-post',
              content:
                "---\ntitle: 'Sample article'\ndate: '2026-01-15'\n---\n\n# Sample body",
              sha: 'base-sha',
            },
          },
        ],
      },
      publishedState: {
        diffContents: [
          'Old body',
          "---\ntitle: 'Sample article'\ndate: '2026-01-15'\n---\n\n# Sample body",
        ],
        publishedHref: 'https://github.com/example/site/pull/12',
        settingsUpdates: [
          {
            id: 'article-one',
            settings: {
              exportFrontmatter: 'title: {{ title }}\ndate: "2026-01-15"',
            },
          },
          {
            id: 'article-one',
            settings: {
              exportFrontmatter: 'title: {{ title }}\ndate: "2026-01-15"',
            },
          },
        ],
        requests: [
          {
            method: 'GET',
            url: '/api/export/sample-site/articles/article-one?slug=sample-post',
            body: null,
          },
          {
            method: 'POST',
            url: '/api/export/sample-site/articles/article-one',
            body: {
              slug: 'sample-post',
              content:
                "---\ntitle: 'Sample article'\ndate: '2026-01-15'\n---\n\n# Sample body",
              sha: 'base-sha',
            },
          },
          {
            method: 'POST',
            url: '/api/export/sample-site/articles/article-one',
            body: {
              slug: 'sample-post',
              content:
                "---\ntitle: 'Sample article'\ndate: '2026-01-15'\n---\n\n# Sample body",
              sha: 'base-sha',
            },
          },
        ],
      },
    })
  })

  it('keeps unsaved template markers when the title and day change', async () => {
    const rerender = renderPublish(
      {},
      {
        article: articleWithoutFrontmatter(),
      },
    )
    vi.setSystemTime(new Date(2026, 1, 16, 9, 5))
    rerender(articleWithoutFrontmatter({ title: 'Updated article' }))
    await waitForFrontmatter(
      'title: {{ title }}\ndate: {{ date }}',
      'Waiting for the unsaved frontmatter template',
    )

    expect(readDestinationState()).toEqual({
      selectedDestination: 'sample-site',
      frontmatter: 'title: {{ title }}\ndate: {{ date }}',
      unavailableMessage: null,
      showDiffDisabled: false,
      canCreatePullRequest: false,
      settingsUpdates: [],
      requests: [],
    })
  })

  it('shows the destination template after reopening an unsaved article', () => {
    renderPublish(
      {},
      {
        article: articleWithoutFrontmatter(),
      },
    )
    const firstOpenFrontmatter = readDestinationState().frontmatter

    act(() => root?.unmount())
    root = undefined
    doc?.destroy()
    doc = undefined
    vi.setSystemTime(new Date(2026, 0, 16, 9, 5))
    renderPublish(
      {},
      {
        article: articleWithoutFrontmatter(),
      },
    )

    expect(readReopenedFrontmatter(firstOpenFrontmatter)).toEqual([
      'title: {{ title }}\ndate: {{ date }}',
      'title: {{ title }}\ndate: {{ date }}',
    ])
  })

  it('keeps manually edited frontmatter when the article title changes', async () => {
    const rerender = renderPublish(
      {},
      {
        article: articleWithoutFrontmatter(),
      },
    )
    await fillTextbox('frontmatter', 'title: "Edited article"')
    rerender(articleWithoutFrontmatter({ title: 'Updated article' }))

    expect(readDestinationState()).toEqual({
      selectedDestination: 'sample-site',
      frontmatter: 'title: "Edited article"',
      unavailableMessage: null,
      showDiffDisabled: false,
      canCreatePullRequest: false,
      settingsUpdates: [
        {
          id: 'article-one',
          settings: { exportFrontmatter: 'title: "Edited article"' },
        },
      ],
      requests: [],
    })
  })

  it('adopts frontmatter received from sync after opening the publish screen', async () => {
    const rerender = renderPublish(
      {},
      {
        article: articleWithoutFrontmatter(),
      },
    )
    rerender({
      ...article,
      exportFrontmatter: 'title: "Synced title"\ndate: "2026-01-14"',
    })
    await waitForFrontmatter(
      'title: "Synced title"\ndate: "2026-01-14"',
      'Waiting for synced frontmatter',
    )

    expect(readDestinationState()).toEqual({
      selectedDestination: 'sample-site',
      frontmatter: 'title: "Synced title"\ndate: "2026-01-14"',
      unavailableMessage: null,
      showDiffDisabled: false,
      canCreatePullRequest: false,
      settingsUpdates: [],
      requests: [],
    })
  })

  it('does not post when saving frontmatter fails', async () => {
    renderPublish(
      {},
      {
        article: articleWithoutFrontmatter(),
      },
    )
    await clickAndWait('差分を見る', waitForDiff)
    settingsUpdateError = new SyncClientError(
      '設定を保存できませんでした。',
      undefined,
    )
    await clickAndWait('PR を作成', async () => {
      await vi.waitFor(() => {
        if (
          document.querySelector('[role="alert"]')?.textContent !==
          '設定を保存できませんでした。'
        )
          throw new Error('Waiting for the frontmatter save error')
      })
    })

    expect(readPublishSaveFailureState()).toEqual({
      error: '設定を保存できませんでした。',
      settingsUpdates: [
        {
          id: 'article-one',
          settings: {
            exportFrontmatter: 'title: {{ title }}\ndate: "2026-01-15"',
          },
        },
      ],
      requests: [
        {
          method: 'GET',
          url: '/api/export/sample-site/articles/article-one?slug=sample-post',
          body: null,
        },
      ],
    })
  })

  it('keeps saved frontmatter after the day and title change before reopening', () => {
    vi.setSystemTime(new Date(2026, 0, 16, 9, 5))
    renderPublish(
      {},
      {
        article: {
          ...article,
          title: 'Updated title',
          exportFrontmatter: 'title: "Saved title"\ndate: "2026-01-13"',
        },
      },
    )

    expect(readDestinationState()).toEqual({
      selectedDestination: 'sample-site',
      frontmatter: 'title: "Saved title"\ndate: "2026-01-13"',
      unavailableMessage: null,
      showDiffDisabled: false,
      canCreatePullRequest: false,
      settingsUpdates: [],
      requests: [],
    })
  })

  it('requires a new diff after the article title changes', async () => {
    const rerender = renderPublish(
      {},
      {
        article: articleWithoutFrontmatter(),
      },
    )
    await clickAndWait('差分を見る', waitForDiff)
    rerender(articleWithoutFrontmatter({ title: 'Updated title' }))
    await waitForFrontmatter(
      'title: {{ title }}\ndate: {{ date }}',
      'Waiting for the saved template to stay visible',
    )

    expect(readPreparedTitleChangeState()).toEqual({
      frontmatter: 'title: {{ title }}\ndate: {{ date }}',
      diffContents: [
        'Old body',
        "---\ntitle: 'Sample article'\ndate: '2026-01-15'\n---\n\n# Sample body",
      ],
      publishButtonDisabled: true,
      requests: [
        {
          method: 'GET',
          url: '/api/export/sample-site/articles/article-one?slug=sample-post',
          body: null,
        },
      ],
    })
  })

  it('prompts to replace a saved destination that is no longer configured', () => {
    renderPublish({ exportDestinationId: 'removed-site' })

    expect(readDestinationState()).toEqual({
      selectedDestination: '公開先を選択',
      frontmatter: 'title: "Sample article"\ndate: "2026-01-15"',
      unavailableMessage:
        '保存済みの公開先は利用できません。公開先を選び直してください。',
      showDiffDisabled: true,
      canCreatePullRequest: false,
      settingsUpdates: [],
      requests: [],
    })
  })

  it('does not show a resolved path when no destination is selected', () => {
    renderPublish({ exportDestinationId: 'removed-site' })

    expect(readSlugState()).toEqual({
      input: null,
      inputFocused: false,
      inputBorderColor: null,
      displayValue: 'sample-post',
      slugError: null,
      dateError: null,
      dateInputInvalid: 'false',
      path: null,
      showDiffDisabled: true,
      publishDisabled: null,
      settingsUpdates: [],
    })
  })

  it('does not request a file or publish when MDX conversion fails', async () => {
    // The real converter downloads remark-mdx on demand, which can outlast vi.waitFor's timeout.
    vi.mocked(exportArticleBody).mockReturnValueOnce(
      errAsync(new Error('MDX 形式に変換できませんでした。')),
    )
    renderPublish(
      {},
      {
        destinations: [
          {
            id: 'sample-site',
            repository: 'example/site',
            base_branch: 'main',
            path_template: 'posts/{slug}.mdx',
            article_url_template: null,
            format: 'mdx',
            frontmatter_template: 'title: {{ title }}\ndate: {{ date }}',
            frontmatter_fields: [],
          },
        ],
      },
    )
    await clickAndWait('差分を見る', async () => {
      await vi.waitFor(() => {
        if (!document.querySelector('[role="alert"]'))
          throw new Error('Waiting for the MDX conversion error')
      })
    })

    expect(readMdxConversionFailureState()).toEqual({
      error: 'MDX 形式に変換できませんでした。',
      diff: false,
      requests: [],
    })
  })

  it('reports the automatic refresh only after the latest diff is ready', async () => {
    const getRequest = {
      method: 'GET',
      url: '/api/export/sample-site/articles/article-one?slug=sample-post&date=2026-01-15',
      body: null,
    }
    const firstPostRequest = {
      method: 'POST',
      url: '/api/export/sample-site/articles/article-one',
      body: {
        date: '2026-01-15',
        slug: 'sample-post',
        content:
          "---\ntitle: 'Sample article'\ndate: '2026-01-15'\n---\n\n# Sample body",
        sha: 'base-sha',
      },
    }
    expect(await exerciseConflictRefresh()).toEqual({
      refreshingState: {
        publishButtonAfterConflict: false,
        error: '公開先のファイルが変更されています。',
        status: '公開先を確認しています…',
        diffContents: null,
        publishButtonDisabled: null,
        requests: [getRequest, firstPostRequest, getRequest],
      },
      refreshedState: {
        publishButtonAfterConflict: true,
        error:
          '公開先のファイルが変更されています。最新の差分を取り直しました。',
        status: null,
        diffContents: [
          'Latest body',
          "---\ntitle: 'Sample article'\ndate: '2026-01-15'\n---\n\n# Sample body",
        ],
        publishButtonDisabled: false,
        requests: [getRequest, firstPostRequest, getRequest],
      },
    })
  })

  it('keeps the first publish date when retrying a conflict the next day', async () => {
    const getRequest = {
      method: 'GET',
      url: '/api/export/sample-site/articles/article-one?slug=sample-post&date=2026-01-15',
      body: null,
    }
    const firstPostRequest = {
      method: 'POST',
      url: '/api/export/sample-site/articles/article-one',
      body: {
        date: '2026-01-15',
        slug: 'sample-post',
        content:
          "---\ntitle: 'Sample article'\ndate: '2026-01-15'\n---\n\n# Sample body",
        sha: 'base-sha',
      },
    }
    const retryPostRequest = {
      method: 'POST',
      url: '/api/export/sample-site/articles/article-one',
      body: {
        date: '2026-01-15',
        slug: 'sample-post',
        content:
          "---\ntitle: 'Sample article'\ndate: '2026-01-15'\n---\n\n# Sample body",
        sha: 'latest-sha',
      },
    }

    const { refreshedState } = await exerciseConflictRefresh(() => {
      vi.setSystemTime(new Date(2026, 0, 16, 9, 5))
    })
    const refreshedDiff = readDiffContents()
    await clickAndWait('PR を作成', waitForPublishedLink)
    const publishedHref = document.querySelector('a')?.getAttribute('href')

    expect(
      readConflictPublishState(refreshedState, refreshedDiff, publishedHref),
    ).toEqual({
      refreshedState: {
        publishButtonAfterConflict: true,
        error:
          '公開先のファイルが変更されています。最新の差分を取り直しました。',
        status: null,
        diffContents: [
          'Latest body',
          "---\ntitle: 'Sample article'\ndate: '2026-01-15'\n---\n\n# Sample body",
        ],
        publishButtonDisabled: false,
        requests: [getRequest, firstPostRequest, getRequest],
      },
      publishedState: {
        diffContents: [
          'Latest body',
          "---\ntitle: 'Sample article'\ndate: '2026-01-15'\n---\n\n# Sample body",
        ],
        publishedHref: 'https://github.com/example/site/pull/12',
        settingsUpdates: [
          {
            id: 'article-one',
            settings: {
              exportFrontmatter: 'title: {{ title }}\ndate: "2026-01-15"',
            },
          },
          {
            id: 'article-one',
            settings: {
              exportFrontmatter: 'title: {{ title }}\ndate: "2026-01-15"',
            },
          },
        ],
        requests: [getRequest, firstPostRequest, getRequest, retryPostRequest],
      },
    })
  })

  it('does not request a file for an invalid slug', () => {
    renderPublish({ exportSlug: '../invalid' })
    const disabled = isButtonDisabled('差分を見る')

    expect(readInvalidSlugState(disabled)).toEqual({
      disabled: true,
      requests: [],
    })
  })
})
