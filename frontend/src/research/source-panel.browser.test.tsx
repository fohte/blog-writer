import '#index.css'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page } from 'vitest/browser'
import * as Y from 'yjs'

import {
  addSource,
  getBody,
  listEvidence,
  listFindings,
  listSources,
  updateSource,
} from '#article/index'
import { isRecord } from '#lib/guards'
import { getSourceBody } from '#lib/source-api'
import { SourcePanel } from '#research/source-panel'

const seenKey = 'blog-writer.sources-seen-at.article-a'

let host: HTMLDivElement | undefined
let root: Root | undefined
let fetchMock: ReturnType<typeof sourceFetchMock>
let deleteStatus = 204
let urlStatus = 200
let sourceBodyStatus = 200
let savedBodies: string[] = []
let sourceBodies = new Map<string, string>()

function seedEvidence(
  doc: Y.Doc,
  evidence: {
    id: string
    from: number
    to: number
    claim: string
    sourceId: string | null
    quote: string
    verdict: 'supported' | 'insufficient' | 'outdated' | 'contradicted'
    checkedAt: string
  },
): void {
  const body = getBody(doc)
  const data = new Y.Map<unknown>()
  data.set(
    'from',
    Y.relativePositionToJSON(
      Y.createRelativePositionFromTypeIndex(body, evidence.from, 1),
    ),
  )
  data.set(
    'to',
    Y.relativePositionToJSON(
      Y.createRelativePositionFromTypeIndex(body, evidence.to, -1),
    ),
  )
  data.set('claim', evidence.claim)
  data.set('sourceId', evidence.sourceId)
  data.set('quote', evidence.quote)
  data.set('verdict', evidence.verdict)
  data.set('checkedAt', evidence.checkedAt)
  doc.getMap<Y.Map<unknown>>('evidence').set(evidence.id, data)
}

function seedFindings(
  doc: Y.Doc,
  findings: {
    id: string
    sourceId: string
    researchedHeading?: string
    text: string
    quote: string
  }[],
): void {
  const data = doc.getMap<Y.Map<unknown>>('findings')
  for (const finding of findings) {
    const item = new Y.Map<unknown>()
    item.set('sourceId', finding.sourceId)
    if (finding.researchedHeading !== undefined) {
      item.set('researchedHeading', finding.researchedHeading)
    }
    item.set('text', finding.text)
    item.set('quote', finding.quote)
    data.set(finding.id, item)
  }
}

function mountSourcePanel(
  doc: Y.Doc,
  options: {
    isMobile?: boolean
    onCloseMobilePanel?: () => void
    onDetailOpenChange?: (open: boolean) => void
  } = {},
) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => {
    root?.render(
      <SourcePanel
        articleId="article-a"
        doc={doc}
        isMobile={options.isMobile ?? false}
        onDetailOpenChange={options.onDetailOpenChange}
        onCloseMobilePanel={options.onCloseMobilePanel ?? (() => {})}
        visible
      />,
    )
  })
}

function sourceFetchMock() {
  return vi.fn((resource: RequestInfo | URL, init?: RequestInit) => {
    const url =
      resource instanceof Request
        ? resource.url
        : resource instanceof URL
          ? resource.href
          : resource
    const sourceId = url.match(/source-bodies\/([^/]+)/)?.[1] ?? 'source-a'
    if (url.endsWith('/url')) {
      const value: unknown =
        typeof init?.body === 'string' ? JSON.parse(init.body) : undefined
      const submittedUrl =
        isRecord(value) && typeof value['url'] === 'string'
          ? value['url']
          : null
      if (urlStatus !== 200 || submittedUrl === null) {
        return Promise.resolve(
          new Response(null, { status: urlStatus === 200 ? 400 : urlStatus }),
        )
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            source_id: sourceId,
            title: '資料のタイトル',
            final_url: submittedUrl,
            published_at: '2025-03-04',
          }),
          { status: 200 },
        ),
      )
    }
    if (url.endsWith('/file')) {
      const form = init?.body
      if (!(form instanceof FormData))
        return Promise.resolve(new Response(null, { status: 400 }))
      const file = form.get('file')
      if (!(file instanceof File))
        return Promise.resolve(new Response(null, { status: 400 }))
      return Promise.resolve(
        new Response(
          JSON.stringify({
            source_id: sourceId,
            title: file.name.replace(/\.[^.]+$/, ''),
            file_name: file.name,
          }),
          { status: 200 },
        ),
      )
    }
    if (init?.method === undefined || init.method === 'GET') {
      return Promise.resolve(
        new Response(
          sourceBodyStatus === 200
            ? JSON.stringify({
                article_id: 'article-a',
                source_id: sourceId,
                body:
                  sourceBodies.get(sourceId) ??
                  '# Sample heading\n\nSaved Markdown body.',
              })
            : null,
          { status: sourceBodyStatus },
        ),
      )
    }
    if (init.method === 'PUT') {
      const value: unknown =
        typeof init.body === 'string' ? JSON.parse(init.body) : undefined
      if (!isRecord(value) || typeof value['body'] !== 'string') {
        return Promise.resolve(new Response(null, { status: 400 }))
      }
      savedBodies.push(value['body'])
      sourceBodies.set(sourceId, value['body'])
      return Promise.resolve(new Response(null, { status: 204 }))
    }
    if (init.method === 'DELETE') {
      sourceBodies.delete(sourceId)
      return Promise.resolve(new Response(null, { status: deleteStatus }))
    }
    return Promise.resolve(new Response(null, { status: 204 }))
  })
}

async function settleUi(doc: Y.Doc) {
  await act(async () => {
    await vi.waitFor(() => {
      if (listSources(doc).length === 0)
        throw new Error('source is still importing')
    })
  })
  await act(async () => {
    await vi.waitFor(() => {
      if (host?.querySelector('[role="status"]'))
        throw new Error('source is still importing')
    })
  })
}

function readOutput(doc: Y.Doc) {
  return {
    sources: listSources(doc).map(({ addedAt, checkedAt, ...source }) => ({
      ...source,
      id: 'generated-source',
      checkedAt: checkedAt === null ? null : 'normalized-date',
      addedAt: addedAt === null ? null : 'normalized-date',
    })),
    findings: listFindings(doc).map(({ ...finding }) => ({
      ...finding,
      id: 'generated-finding',
      sourceId: 'generated-source',
    })),
    renderedTitle: host?.querySelector('[role="listitem"] span')?.textContent,
  }
}

function readFetchCalls() {
  return fetchMock.mock.calls.map(([resource, init]) => {
    const url =
      resource instanceof Request
        ? resource.url
        : resource instanceof URL
          ? resource.href
          : resource
    return {
      url: url.replace(
        /source-bodies\/[0-9a-f-]{36}/g,
        'source-bodies/generated-source',
      ),
      method: init?.method ?? 'GET',
    }
  })
}

function readRouteOutput(doc: Y.Doc) {
  return { ...readOutput(doc), fetchCalls: readFetchCalls() }
}

function dispatchPaste(target: Element | null | undefined, text: string) {
  const transfer = new DataTransfer()
  transfer.setData('text/plain', text)
  const event = new ClipboardEvent('paste', {
    bubbles: true,
    cancelable: true,
    clipboardData: transfer,
  })
  act(() => {
    target?.dispatchEvent(event)
  })
  return event
}

function openPasteField(): HTMLTextAreaElement | null | undefined {
  act(() => {
    ;[...(host?.querySelectorAll('button') ?? [])]
      .find((button) => button.textContent === '本文を貼り付けて登録')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
  return host?.querySelector('textarea')
}

function submitUrlField(value: string): HTMLInputElement | null | undefined {
  const field = host?.querySelector<HTMLInputElement>('input[name="url"]')
  if (!field) return field
  field.value = value
  act(() => {
    field.form?.requestSubmit()
  })
  return field
}

function readUrlFieldOutput(
  doc: Y.Doc,
  field: HTMLInputElement | null | undefined,
) {
  return {
    ...readOutput(doc),
    alert: host?.querySelector('[role="alert"]')?.textContent,
    fieldValue: field?.value,
  }
}

function createCheckedSourceDoc(): Y.Doc {
  const doc = new Y.Doc()
  const checkedAt = '2026-01-14T00:00:00.000Z'
  getBody(doc).insert(0, 'First claim. Second claim.')
  addSource(doc, {
    id: 'source-a',
    kind: 'url',
    title: '資料ページ',
    url: 'https://data.example.invalid/report',
    fileName: null,
    checkedAt,
    status: 'ready',
  })
  seedEvidence(doc, {
    id: 'evidence-a',
    from: 0,
    to: 12,
    claim: 'First claim.',
    sourceId: 'source-a',
    quote: '最初の引用',
    verdict: 'supported',
    checkedAt,
  })
  seedEvidence(doc, {
    id: 'evidence-b',
    from: 13,
    to: 26,
    claim: 'Second claim.',
    sourceId: 'source-a',
    quote: '次の引用',
    verdict: 'outdated',
    checkedAt,
  })
  return doc
}

function readSourceRow() {
  return host?.querySelector('[role="listitem"]')?.textContent
}

function clickSource(title: string) {
  act(() => {
    ;[...(host?.querySelectorAll('button') ?? [])]
      .find(
        (button) =>
          button
            .querySelector<HTMLElement>('.font-semibold')
            ?.innerText.trim() === title,
      )
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

function clickSourceMetadata(title: string) {
  act(() => {
    const button = [...(host?.querySelectorAll('button') ?? [])].find(
      (item) =>
        item.querySelector<HTMLElement>('.font-semibold')?.innerText.trim() ===
        title,
    )
    button
      ?.querySelector('.font-mono')
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

function clickDetailBack() {
  act(() => {
    host
      ?.querySelector<HTMLButtonElement>(
        'button[aria-label="一覧に戻る"], button[aria-label="資料一覧に戻る"]',
      )
      ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

function addReadySource(
  doc: Y.Doc,
  id: string,
  title: string,
  url: string | null = 'https://data.example.invalid/report',
  summary = '',
) {
  addSource(doc, {
    id,
    kind: 'url',
    title,
    url,
    fileName: null,
    checkedAt: '2026-12-10T00:00:00.000Z',
    status: 'ready',
    summary,
  })._unsafeUnwrap()
}

function readDetailOutput() {
  const detail = host?.querySelector('[aria-label="資料の詳細"]')
  const title = detail?.querySelector('#source-detail-title')
  const link = detail?.querySelector<HTMLAnchorElement>('a[target="_blank"]')
  return {
    title: title?.textContent,
    metadata: title?.nextElementSibling?.textContent,
    summary: detail?.querySelector('p.whitespace-pre-wrap')?.textContent,
    finding: detail?.querySelector<HTMLButtonElement>(
      '[aria-label$="の要点"] button',
    )?.textContent,
    body: detail?.querySelector('.border-t .whitespace-pre-wrap')?.textContent,
    back: detail?.querySelector<HTMLButtonElement>(
      'button[aria-label="一覧に戻る"], button[aria-label="資料一覧に戻る"]',
    )?.textContent,
    close: [...(detail?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent === '閉じる',
    )?.textContent,
    link: link
      ? { href: link.getAttribute('href'), target: link.target, rel: link.rel }
      : undefined,
  }
}

function readMobileSourceDetailOutput(row: string | undefined) {
  return { row, detailTitle: readDetailOutput().title }
}

function readDetailText() {
  return host?.querySelector('[aria-label="資料の詳細"]')?.textContent ?? ''
}

function readBodyLoadOutput() {
  return {
    body: readDetailOutput().body,
    status: host?.querySelector('[role="status"]')?.textContent,
    alert: host?.querySelector('[role="alert"]')?.textContent,
    fetchCalls: readFetchCalls(),
    fetchSignals: fetchMock.mock.calls.map(([, init]) => init?.signal?.aborted),
  }
}

async function waitForLoadedBody(expectedBody?: string) {
  await act(async () => {
    await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
  })
  await vi.waitFor(() => {
    const body = readDetailOutput().body
    if (expectedBody === undefined ? body === undefined : body !== expectedBody)
      throw new Error(
        `source body is still loading: ${JSON.stringify(readBodyLoadOutput())}`,
      )
  })
}

function changeTextarea(textarea: HTMLTextAreaElement, value: string) {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    'value',
  )
  if (descriptor?.set === undefined) {
    throw new Error('Textarea value setter is unavailable')
  }
  descriptor.set.call(textarea, value)
  act(() => {
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function readEditableDropOutput(
  pasteEvent: ClipboardEvent,
  dragOverEvent: DragEvent,
  dropEvent: DragEvent,
  doc: Y.Doc,
) {
  return {
    pastePrevented: pasteEvent.defaultPrevented,
    dragOverPrevented: dragOverEvent.defaultPrevented,
    dropPrevented: dropEvent.defaultPrevented,
    sources: listSources(doc).map(({ addedAt, ...source }) => ({
      ...source,
      addedAt: addedAt === null ? null : 'normalized-date',
    })),
    fetchCalls: readFetchCalls(),
  }
}

function readDeleteOutput(doc: Y.Doc) {
  return {
    sources: listSources(doc).map(({ addedAt, ...source }) => ({
      ...source,
      addedAt: addedAt === null ? null : 'normalized-date',
    })),
    findings: listFindings(doc),
    deleteCalls: readFetchCalls(),
  }
}

function readDeleteFailureOutput(doc: Y.Doc) {
  return {
    sources: listSources(doc).map(({ addedAt, ...source }) => ({
      ...source,
      addedAt: addedAt === null ? null : 'normalized-date',
    })),
    alert: host?.querySelector('[role="alert"]')?.textContent,
    deleteCalls: readFetchCalls(),
  }
}

function readImportFailureOutput(doc: Y.Doc) {
  return {
    ...readOutput(doc),
    alert: host?.querySelector('[role="alert"]')?.textContent,
    fetchCalls: readFetchCalls(),
  }
}

function readBodyRecoveryOutput(doc: Y.Doc) {
  return { ...readOutput(doc), savedBodies, fetchCalls: readFetchCalls() }
}

function readTransferOutput(
  pasteEvent: ClipboardEvent,
  afterPaste: { detailOpen: boolean; pending: string | undefined },
  pasteError: string | undefined,
  dropEvent: DragEvent,
  afterDrop: { detailOpen: boolean; pending: string | undefined },
  doc: Y.Doc,
) {
  return {
    pastePrevented: pasteEvent.defaultPrevented,
    afterPaste,
    pasteError,
    dropPrevented: dropEvent.defaultPrevented,
    afterDrop,
    importedTitle: listSources(doc).find(
      (source) => source.fileName === 'field-notes.md',
    )?.title,
  }
}

function readRecoveryCycleOutput(
  failedImport: ReturnType<typeof readImportFailureOutput>,
  doc: Y.Doc,
) {
  return { failedImport, recovered: readBodyRecoveryOutput(doc) }
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  deleteStatus = 204
  urlStatus = 200
  sourceBodyStatus = 200
  savedBodies = []
  sourceBodies = new Map()
  window.localStorage.clear()
  window.localStorage.setItem(seenKey, '2999-01-01T00:00:00.000Z')
  fetchMock = sourceFetchMock()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  host?.remove()
  host = undefined
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('SourcePanel', () => {
  it('reads a stored source body from the API', async () => {
    sourceBodies.set('source-a', '# Sample heading')

    const result = await getSourceBody(
      fetchMock,
      'article-a',
      'source-a',
      new AbortController().signal,
    ).match(
      (body) => ({ kind: 'success', body }),
      (error) => ({ kind: 'error', message: error.message }),
    )

    expect(result).toEqual({ kind: 'success', body: '# Sample heading' })
  })

  it('registers a pasted URL without extracting a summary or findings', async () => {
    const doc = new Y.Doc()
    mountSourcePanel(doc)
    dispatchPaste(
      host?.querySelector('[aria-labelledby="source-panel-heading"]'),
      'https://data.example.invalid/report',
    )
    await settleUi(doc)

    expect(readRouteOutput(doc)).toEqual({
      sources: [
        {
          id: 'generated-source',
          kind: 'url',
          title: '資料のタイトル',
          url: 'https://data.example.invalid/report',
          fileName: null,
          checkedAt: 'normalized-date',
          addedAt: 'normalized-date',
          publishedAt: '2025-03-04',
          status: 'ready',
          summary: '',
        },
      ],
      findings: [],
      renderedTitle: '資料のタイトル',
      fetchCalls: [
        {
          url: '/api/articles/article-a/source-bodies/generated-source/url',
          method: 'POST',
        },
      ],
    })
    doc.destroy()
  })

  it('registers a dropped file without extracting a summary or findings', async () => {
    const doc = new Y.Doc()
    mountSourcePanel(doc)
    const transfer = new DataTransfer()
    transfer.items.add(
      new File(['資料本文'], 'annual-summary.md', { type: 'text/markdown' }),
    )
    act(() => {
      host
        ?.querySelector('[aria-labelledby="source-panel-heading"]')
        ?.dispatchEvent(
          new DragEvent('drop', {
            bubbles: true,
            cancelable: true,
            dataTransfer: transfer,
          }),
        )
    })
    await settleUi(doc)

    expect(readRouteOutput(doc)).toEqual({
      sources: [
        {
          id: 'generated-source',
          kind: 'file',
          title: 'annual-summary',
          url: null,
          fileName: 'annual-summary.md',
          checkedAt: 'normalized-date',
          addedAt: 'normalized-date',
          publishedAt: null,
          status: 'ready',
          summary: '',
        },
      ],
      findings: [],
      renderedTitle: 'annual-summary',
      fetchCalls: [
        {
          url: '/api/articles/article-a/source-bodies/generated-source/file',
          method: 'POST',
        },
      ],
    })
    doc.destroy()
  })

  it('registers a URL submitted from the add field and clears the field', async () => {
    const doc = new Y.Doc()
    mountSourcePanel(doc)
    const field = submitUrlField('https://data.example.invalid/report')
    await settleUi(doc)

    const readOutput = () => ({
      ...readUrlFieldOutput(doc, field),
      fetchCalls: readFetchCalls(),
    })
    expect(readOutput()).toEqual({
      sources: [
        {
          id: 'generated-source',
          kind: 'url',
          title: '資料のタイトル',
          url: 'https://data.example.invalid/report',
          fileName: null,
          checkedAt: 'normalized-date',
          addedAt: 'normalized-date',
          publishedAt: '2025-03-04',
          status: 'ready',
          summary: '',
        },
      ],
      findings: [],
      renderedTitle: '資料のタイトル',
      alert: undefined,
      fieldValue: '',
      fetchCalls: [
        {
          url: '/api/articles/article-a/source-bodies/generated-source/url',
          method: 'POST',
        },
      ],
    })
    doc.destroy()
  })

  it('keeps text without a URL in the add field and explains why nothing was added', () => {
    const doc = new Y.Doc()
    mountSourcePanel(doc)
    const field = submitUrlField('資料ページ')

    expect(readUrlFieldOutput(doc, field)).toEqual({
      sources: [],
      findings: [],
      renderedTitle: undefined,
      alert: 'URL を読み取れませんでした。',
      fieldValue: '資料ページ',
    })
    doc.destroy()
  })

  it('registers a file chosen from the file picker', async () => {
    const doc = new Y.Doc()
    mountSourcePanel(doc)
    const picker = host?.querySelector<HTMLInputElement>('input[type="file"]')
    if (!picker) throw new Error('file picker is not rendered')
    const transfer = new DataTransfer()
    transfer.items.add(
      new File(['資料本文'], 'annual-summary.md', { type: 'text/markdown' }),
    )
    picker.files = transfer.files
    act(() => {
      picker.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await settleUi(doc)

    expect(readRouteOutput(doc)).toEqual({
      sources: [
        {
          id: 'generated-source',
          kind: 'file',
          title: 'annual-summary',
          url: null,
          fileName: 'annual-summary.md',
          checkedAt: 'normalized-date',
          addedAt: 'normalized-date',
          publishedAt: null,
          status: 'ready',
          summary: '',
        },
      ],
      findings: [],
      renderedTitle: 'annual-summary',
      fetchCalls: [
        {
          url: '/api/articles/article-a/source-bodies/generated-source/file',
          method: 'POST',
        },
      ],
    })
    doc.destroy()
  })

  const withMark = '資料ページ新規 example.invalid · 取得済み×'
  const withoutMark = '資料ページ example.invalid · 取得済み×'

  it.each([
    ['added after the last visit', '2000-01-01T00:00:00.000Z', true, withMark],
    ['added on a first visit', null, true, withMark],
    [
      'added before the last visit',
      '2999-01-01T00:00:00.000Z',
      true,
      withoutMark,
    ],
    ['saved before added times existed', null, false, withoutMark],
  ])('marks new sources for a source %s', (_, seenAt, hasAddedAt, expected) => {
    if (seenAt === null) window.localStorage.removeItem(seenKey)
    else window.localStorage.setItem(seenKey, seenAt)
    const doc = new Y.Doc()
    const id = addSource(doc, {
      id: 'source-new',
      kind: 'url',
      title: '資料ページ',
      url: 'https://example.invalid/new',
      fileName: null,
      checkedAt: null,
    })._unsafeUnwrap().id
    if (!hasAddedAt) updateSource(doc, id, { addedAt: null })._unsafeUnwrap()
    mountSourcePanel(doc)

    expect(readSourceRow()).toBe(expected)
    doc.destroy()
  })

  it('places the new label at the end of mobile metadata', () => {
    window.localStorage.setItem(seenKey, '2000-01-01T00:00:00.000Z')
    const doc = new Y.Doc()
    addSource(doc, {
      id: 'source-new',
      kind: 'url',
      title: '資料ページ',
      url: 'https://example.invalid/new',
      fileName: null,
      checkedAt: null,
    })._unsafeUnwrap()
    mountSourcePanel(doc, { isMobile: true })

    expect(readSourceRow()).toEqual(
      '資料ページ example.invalid · 取得済み · 新規×',
    )
    doc.destroy()
  })

  it('aligns the delete and paste buttons with an iPhone list row', () => {
    const mobileDoc = new Y.Doc()
    addSource(mobileDoc, {
      id: 'source-a',
      kind: 'url',
      title: '取得できない資料',
      url: 'https://data.example.invalid/report',
      fileName: null,
      checkedAt: null,
      status: 'unavailable',
    })._unsafeUnwrap()
    mountSourcePanel(mobileDoc, { isMobile: true })

    const readMobileLayout = () => {
      const row = host?.querySelector<HTMLElement>('[role="listitem"]')
      const deleteButton = row?.querySelector<HTMLButtonElement>(
        'button[aria-label="資料「取得できない資料」を削除"]',
      )
      const metadata = row?.querySelector<HTMLElement>(
        '.font-mono.source-meta-text',
      )
      const pasteButton = [...(row?.querySelectorAll('button') ?? [])].find(
        (button) => button.textContent === '本文を貼り付けて登録',
      )
      const deleteBounds = deleteButton?.getBoundingClientRect()
      const metadataBounds = metadata?.getBoundingClientRect()
      const pasteBounds = pasteButton?.getBoundingClientRect()
      return {
        deleteCenterFromViewportRight:
          deleteBounds === undefined
            ? undefined
            : Math.round(
                window.innerWidth -
                  (deleteBounds.left + deleteBounds.width / 2),
              ),
        deleteHeight:
          deleteBounds === undefined
            ? undefined
            : Math.round(deleteBounds.height),
        deleteWidth:
          deleteBounds === undefined
            ? undefined
            : Math.round(deleteBounds.width),
        pasteGap:
          metadataBounds === undefined || pasteBounds === undefined
            ? undefined
            : Math.round(pasteBounds.top - metadataBounds.bottom),
        pasteHeight:
          pasteBounds === undefined
            ? undefined
            : Math.round(pasteBounds.height),
      }
    }
    expect(readMobileLayout()).toEqual({
      deleteCenterFromViewportRight: 24,
      deleteHeight: 44,
      deleteWidth: 48,
      pasteGap: 8,
      pasteHeight: 44,
    })
    mobileDoc.destroy()
  })

  it('aligns the delete button after the evidence count on desktop', () => {
    const desktopDoc = createCheckedSourceDoc()
    mountSourcePanel(desktopDoc)
    const readDesktopLayout = () => {
      const row = host?.querySelector<HTMLElement>('[role="listitem"]')
      const deleteButton = row?.querySelector<HTMLButtonElement>(
        'button[aria-label="資料「資料ページ」を削除"]',
      )
      const evidence = [
        ...(row?.querySelectorAll<HTMLElement>(
          'span.font-mono.source-meta-text',
        ) ?? []),
      ].find((item) => item.textContent === '根拠 2 · 要確認 1')
      const deleteBounds = deleteButton?.getBoundingClientRect()
      const evidenceBounds = evidence?.getBoundingClientRect()
      return {
        deleteRightFromViewport:
          deleteBounds === undefined
            ? undefined
            : Math.round(window.innerWidth - deleteBounds.right),
        evidenceToDeleteGap:
          evidenceBounds === undefined || deleteBounds === undefined
            ? undefined
            : Math.round(deleteBounds.left - evidenceBounds.right),
      }
    }
    expect(readDesktopLayout()).toEqual({
      deleteRightFromViewport: 14,
      evidenceToDeleteGap: 8,
    })
    desktopDoc.destroy()
  })

  it('counts the evidence of a source and the sentences that need review', () => {
    const doc = createCheckedSourceDoc()
    mountSourcePanel(doc)

    expect(readSourceRow()).toBe(
      '資料ページ根拠 2 · 要確認 1 data.example.invalid · 取得 2026-01-14×',
    )
    doc.destroy()
  })

  it('counts a sentence edited after its check as needing review', () => {
    const doc = createCheckedSourceDoc()
    mountSourcePanel(doc)
    act(() => {
      getBody(doc).insert(5, ' edited')
    })

    expect(readSourceRow()).toBe(
      '資料ページ根拠 2 · 要確認 2 data.example.invalid · 取得 2026-01-14 · 確認後に編集 1×',
    )
    doc.destroy()
  })

  it('opens a source when the mobile metadata row is clicked', async () => {
    const doc = createCheckedSourceDoc()
    mountSourcePanel(doc, { isMobile: true })
    const row = readSourceRow()

    clickSourceMetadata('資料ページ')
    await waitForLoadedBody()

    expect(readMobileSourceDetailOutput(row)).toEqual({
      row: '資料ページ data.example.invalid · 取得 2026-01-14 根拠 2 · 要確認 1×',
      detailTitle: '資料ページ',
    })
    doc.destroy()
  })

  it('keeps URL text pasted into the body field as body text', () => {
    const doc = new Y.Doc()
    addSource(doc, {
      id: 'source-a',
      kind: 'url',
      title: '資料ページ',
      url: 'https://data.example.invalid/report',
      fileName: null,
      checkedAt: null,
      publishedAt: null,
      status: 'unavailable',
    })
    mountSourcePanel(doc)
    const textarea = openPasteField()
    if (!textarea) throw new Error('paste field is not rendered')
    const event = dispatchPaste(
      textarea,
      '資料本文 https://data.example.invalid/appendix',
    )
    const transfer = new DataTransfer()
    transfer.setData(
      'text/plain',
      '資料本文 https://data.example.invalid/appendix',
    )
    const dragOverEvent = new DragEvent('dragover', {
      bubbles: true,
      cancelable: true,
      dataTransfer: transfer,
    })
    const dropEvent = new DragEvent('drop', {
      bubbles: true,
      cancelable: true,
      dataTransfer: transfer,
    })
    act(() => {
      textarea.dispatchEvent(dragOverEvent)
      textarea.dispatchEvent(dropEvent)
    })

    expect(
      readEditableDropOutput(event, dragOverEvent, dropEvent, doc),
    ).toEqual({
      pastePrevented: false,
      dragOverPrevented: false,
      dropPrevented: false,
      sources: [
        {
          id: 'source-a',
          kind: 'url',
          title: '資料ページ',
          url: 'https://data.example.invalid/report',
          fileName: null,
          checkedAt: null,
          addedAt: 'normalized-date',
          publishedAt: null,
          status: 'unavailable',
          summary: '',
        },
      ],
      fetchCalls: [],
    })
    doc.destroy()
  })

  it('removes the document source and its findings after the body is deleted', async () => {
    const doc = new Y.Doc()
    addSource(doc, {
      id: 'source-a',
      kind: 'url',
      title: '資料ページ',
      url: 'https://data.example.invalid/report',
      fileName: null,
      checkedAt: null,
      publishedAt: null,
    })
    seedFindings(doc, [
      {
        id: 'finding-a',
        sourceId: 'source-a',
        text: '要点',
        quote: '引用',
      },
    ])
    mountSourcePanel(doc)
    act(() => {
      host
        ?.querySelector('button[aria-label="資料「資料ページ」を削除"]')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await act(async () => {
      await vi.waitFor(() => {
        if (listSources(doc).length > 0)
          throw new Error('source is still present')
      })
    })

    expect(readDeleteOutput(doc)).toEqual({
      sources: [],
      findings: [],
      deleteCalls: [
        {
          url: '/api/articles/article-a/source-bodies/source-a',
          method: 'DELETE',
        },
      ],
    })
    doc.destroy()
  })

  it('keeps the document source when deleting its body fails', async () => {
    const doc = new Y.Doc()
    addSource(doc, {
      id: 'source-a',
      kind: 'url',
      title: '資料ページ',
      url: 'https://data.example.invalid/report',
      fileName: null,
      checkedAt: null,
      publishedAt: null,
    })
    deleteStatus = 500
    mountSourcePanel(doc)
    const deleteButton = host?.querySelector<HTMLButtonElement>(
      'button[aria-label="資料「資料ページ」を削除"]',
    )
    await act(async () => {
      deleteButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
    })

    expect(readDeleteFailureOutput(doc)).toEqual({
      sources: [
        {
          id: 'source-a',
          kind: 'url',
          title: '資料ページ',
          url: 'https://data.example.invalid/report',
          fileName: null,
          checkedAt: null,
          addedAt: 'normalized-date',
          publishedAt: null,
          status: 'ready',
          summary: '',
        },
      ],
      alert: '資料本文を削除できませんでした: HTTP 500',
      deleteCalls: [
        {
          url: '/api/articles/article-a/source-bodies/source-a',
          method: 'DELETE',
        },
      ],
    })
    doc.destroy()
  })

  it('tells a login-required URL apart from other failed imports', async () => {
    const doc = new Y.Doc()
    urlStatus = 424
    mountSourcePanel(doc)
    dispatchPaste(
      host?.querySelector('[aria-labelledby="source-panel-heading"]'),
      'https://data.example.invalid/report',
    )
    await settleUi(doc)

    const readResult = () => ({
      row: readSourceRow(),
      alert: host?.querySelector('[role="alert"]')?.textContent,
    })
    expect(readResult()).toEqual({
      row: 'data.example.invalid data.example.invalid · 取得できず (要ログイン)×本文を貼り付けて登録',
      alert: 'ログインが必要なページのため、資料ページを取得できませんでした。',
    })
    doc.destroy()
  })

  it('keeps a failed URL import available for pasted body recovery', async () => {
    const doc = new Y.Doc()
    urlStatus = 500
    mountSourcePanel(doc)
    dispatchPaste(
      host?.querySelector('[aria-labelledby="source-panel-heading"]'),
      'https://data.example.invalid/report',
    )
    await settleUi(doc)
    const failedImport = readImportFailureOutput(doc)
    const textarea = openPasteField()
    if (!textarea) throw new Error('paste field is not rendered')
    const body = '本文を手動登録します。 https://data.example.invalid/appendix'
    changeTextarea(textarea, body)
    dispatchPaste(textarea, body)
    act(() => {
      ;[...(host?.querySelectorAll('button') ?? [])]
        .find((button) => button.textContent === '本文を登録')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await settleUi(doc)

    expect(readRecoveryCycleOutput(failedImport, doc)).toEqual({
      failedImport: {
        sources: [
          {
            id: 'generated-source',
            kind: 'url',
            title: 'data.example.invalid',
            url: 'https://data.example.invalid/report',
            fileName: null,
            checkedAt: null,
            addedAt: 'normalized-date',
            publishedAt: null,
            status: 'unavailable',
            summary: '',
          },
        ],
        findings: [],
        renderedTitle: 'data.example.invalid',
        alert: '資料ページを取得できませんでした: HTTP 500',
        fetchCalls: [
          {
            url: '/api/articles/article-a/source-bodies/generated-source/url',
            method: 'POST',
          },
        ],
      },
      recovered: {
        sources: [
          {
            id: 'generated-source',
            kind: 'url',
            title: 'data.example.invalid',
            url: 'https://data.example.invalid/report',
            fileName: null,
            checkedAt: 'normalized-date',
            addedAt: 'normalized-date',
            publishedAt: null,
            status: 'ready',
            summary: '',
          },
        ],
        findings: [],
        renderedTitle: 'data.example.invalid',
        savedBodies: [body],
        fetchCalls: [
          {
            url: '/api/articles/article-a/source-bodies/generated-source/url',
            method: 'POST',
          },
          {
            url: '/api/articles/article-a/source-bodies/generated-source',
            method: 'PUT',
          },
        ],
      },
    })
    doc.destroy()
  })

  it('opens a source as a detail and returns to the unchanged list', async () => {
    const doc = new Y.Doc()
    addReadySource(
      doc,
      'source-a',
      '資料ページ',
      'https://data.example.invalid/report',
      '保存済みの要約です。',
    )
    seedFindings(doc, [
      {
        id: 'finding-a',
        sourceId: 'source-a',
        text: '保存済みの要点です。',
        quote: '保存済みの引用です。',
      },
    ])
    const body = '# Saved heading\n\nSaved Markdown body.'
    sourceBodies.set('source-a', body)
    mountSourcePanel(doc)
    clickSource('資料ページ')
    await waitForLoadedBody(body)

    const detail = readDetailOutput()
    clickDetailBack()
    const readOutput = () => ({
      detail,
      listAfterBack: readSourceRow(),
      detailAfterBack: readDetailOutput().title,
      fetchCalls: readFetchCalls(),
    })
    expect(readOutput()).toEqual({
      detail: {
        title: '資料ページ',
        metadata: 'data.example.invalid · 取得 2026-12-10',
        summary: '保存済みの要約です。',
        finding: '保存済みの要点です。',
        body,
        back: '‹ 一覧',
        close: undefined,
        link: {
          href: 'https://data.example.invalid/report',
          target: '_blank',
          rel: 'noreferrer',
        },
      },
      listAfterBack: '資料ページ data.example.invalid · 取得 2026-12-10×',
      detailAfterBack: undefined,
      fetchCalls: [
        {
          url: '/api/articles/article-a/source-bodies/source-a',
          method: 'GET',
        },
      ],
    })
    doc.destroy()
  })

  it('notifies the editor when a source detail opens and closes', async () => {
    const doc = createCheckedSourceDoc()
    const onDetailOpenChange = vi.fn<(open: boolean) => void>()
    mountSourcePanel(doc, { onDetailOpenChange })

    clickSource('資料ページ')
    await waitForLoadedBody()
    clickDetailBack()

    expect(onDetailOpenChange.mock.calls).toEqual([[false], [true], [false]])
    doc.destroy()
  })

  it('shows the edited evidence count in the source detail', async () => {
    const doc = createCheckedSourceDoc()
    act(() => {
      getBody(doc).insert(5, ' revised')
    })
    mountSourcePanel(doc)
    clickSource('資料ページ')
    await waitForLoadedBody()

    expect(readDetailOutput().metadata).toEqual(
      'data.example.invalid · 取得 2026-01-14 · 確認後に編集 1',
    )
    doc.destroy()
  })

  it('returns to the list for accepted paste and drop transfers from a detail', async () => {
    const doc = new Y.Doc()
    addReadySource(doc, 'source-a', '既存資料', null)
    mountSourcePanel(doc)
    clickSource('既存資料')
    await waitForLoadedBody()

    urlStatus = 500
    const pasteEvent = dispatchPaste(
      host?.querySelector('[aria-label="資料の詳細"]'),
      'https://data.example.invalid/new',
    )
    const afterPaste = {
      detailOpen:
        host !== undefined &&
        host.querySelector('[aria-label="資料の詳細"]') !== null,
      pending: host?.querySelector('[aria-label="資料一覧"] [role="status"]')
        ?.textContent,
    }
    await act(async () => {
      await vi.waitFor(() => {
        if (!listSources(doc).some((source) => source.status === 'unavailable'))
          throw new Error('failed source is not in the list yet')
      })
    })
    const pasteError = host?.querySelector('[role="alert"]')?.textContent

    clickSource('既存資料')
    await waitForLoadedBody()
    const transfer = new DataTransfer()
    transfer.items.add(
      new File(['本文'], 'field-notes.md', { type: 'text/markdown' }),
    )
    const dropEvent = new DragEvent('drop', {
      bubbles: true,
      cancelable: true,
      dataTransfer: transfer,
    })
    act(() => {
      host?.querySelector('[aria-label="資料の詳細"]')?.dispatchEvent(dropEvent)
    })
    const afterDrop = {
      detailOpen:
        host !== undefined &&
        host.querySelector('[aria-label="資料の詳細"]') !== null,
      pending: host?.querySelector('[aria-label="資料一覧"] [role="status"]')
        ?.textContent,
    }
    await act(async () => {
      await vi.waitFor(() => {
        if (
          !listSources(doc).some(
            (source) => source.fileName === 'field-notes.md',
          )
        )
          throw new Error('dropped source is not in the list yet')
      })
    })

    expect(
      readTransferOutput(
        pasteEvent,
        afterPaste,
        pasteError,
        dropEvent,
        afterDrop,
        doc,
      ),
    ).toEqual({
      pastePrevented: true,
      afterPaste: { detailOpen: false, pending: '取り込み中' },
      pasteError: '資料ページを取得できませんでした: HTTP 500',
      dropPrevented: true,
      afterDrop: { detailOpen: false, pending: '取り込み中' },
      importedTitle: 'field-notes',
    })
    doc.destroy()
  })

  it('shows a saved body without empty summary or finding labels', async () => {
    const doc = new Y.Doc()
    addReadySource(doc, 'source-a', '貼り付けた資料', null)
    const body = '# Raw Markdown\n\n- First item'
    sourceBodies.set('source-a', body)
    mountSourcePanel(doc)
    clickSource('貼り付けた資料')
    await waitForLoadedBody(body)

    const readOutput = () => ({
      detail: readDetailOutput(),
      detailText: readDetailText(),
    })
    expect(readOutput()).toEqual({
      detail: {
        title: '貼り付けた資料',
        metadata: '貼り付けた資料 · 取得 2026-12-10',
        summary: undefined,
        finding: undefined,
        body,
        back: '‹ 一覧',
        close: undefined,
        link: undefined,
      },
      detailText:
        '‹ 一覧貼り付けた資料貼り付けた資料 · 取得 2026-12-10# Raw Markdown\n\n- First item',
    })
    doc.destroy()
  })

  it('decorates Markdown markers in a CRLF source body without changing its text', async () => {
    const doc = new Y.Doc()
    addReadySource(doc, 'source-a', '改行を含む資料', null)
    const body = '# Heading\r\n- item\r\n'
    sourceBodies.set('source-a', body)
    mountSourcePanel(doc)
    clickSource('改行を含む資料')
    await waitForLoadedBody(body)

    const readOutput = () => {
      const loadedBody = host?.querySelector('.border-t .whitespace-pre-wrap')
      return {
        body: loadedBody?.textContent,
        markers: [
          ...(loadedBody?.querySelectorAll('.font-mono.text-destructive') ??
            []),
        ].map((marker) => marker.textContent),
        headings: [...(loadedBody?.querySelectorAll('strong') ?? [])].map(
          (heading) => heading.textContent,
        ),
      }
    }
    expect(readOutput()).toEqual({
      body,
      markers: ['# ', '- '],
      headings: ['Heading\r'],
    })
    doc.destroy()
  })

  it('shows the stored quote when a finding is opened in the detail', async () => {
    const doc = new Y.Doc()
    addReadySource(doc, 'source-a', '資料ページ', null)
    seedFindings(doc, [
      {
        id: 'finding-a',
        sourceId: 'source-a',
        text: '保存済みの要点です。',
        quote: '資料本文からの引用です。',
      },
    ])
    mountSourcePanel(doc)
    clickSource('資料ページ')
    await waitForLoadedBody()
    act(() => {
      ;[...(host?.querySelectorAll('button') ?? [])]
        .find((button) => button.textContent === '保存済みの要点です。')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    const readOutput = () => ({
      finding: [...(host?.querySelectorAll('button') ?? [])].find(
        (button) => button.textContent === '保存済みの要点です。',
      )?.textContent,
      quote: document.body.querySelector('blockquote')?.textContent,
    })
    expect(readOutput()).toEqual({
      finding: '保存済みの要点です。',
      quote: '資料本文からの引用です。',
    })
    doc.destroy()
  })

  it('shows offline detail and loads the body when the browser reconnects', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const doc = new Y.Doc()
    addReadySource(doc, 'source-a', '資料ページ', null)
    const body = '# Reconnected body'
    sourceBodies.set('source-a', body)
    mountSourcePanel(doc)
    clickSource('資料ページ')
    const offlineMessage = host?.querySelector('[role="status"]')?.textContent
    const callsWhileOffline = readFetchCalls()
    onLine.mockReturnValue(true)
    act(() => {
      window.dispatchEvent(new Event('online'))
    })
    await waitForLoadedBody(body)

    const readOutput = () => ({
      offlineMessage,
      callsWhileOffline,
      body: readDetailOutput().body,
      fetchCalls: readFetchCalls(),
    })
    expect(readOutput()).toEqual({
      offlineMessage: '本文はつながってから読めます。',
      callsWhileOffline: [],
      body,
      fetchCalls: [
        {
          url: '/api/articles/article-a/source-bodies/source-a',
          method: 'GET',
        },
      ],
    })
    doc.destroy()
  })

  it('keeps the loaded body available when the browser goes offline', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    const doc = new Y.Doc()
    addReadySource(doc, 'source-a', '資料ページ', null)
    const body = '# Saved while online'
    sourceBodies.set('source-a', body)
    mountSourcePanel(doc)
    clickSource('資料ページ')
    await waitForLoadedBody(body)

    onLine.mockReturnValue(false)
    act(() => {
      window.dispatchEvent(new Event('offline'))
    })
    onLine.mockReturnValue(true)
    act(() => {
      window.dispatchEvent(new Event('online'))
    })

    const readOutput = () => ({
      body: readDetailOutput().body,
      status: host?.querySelector('[role="status"]')?.textContent,
      fetchCalls: readFetchCalls(),
    })
    expect(readOutput()).toEqual({
      body,
      status: undefined,
      fetchCalls: [
        {
          url: '/api/articles/article-a/source-bodies/source-a',
          method: 'GET',
        },
      ],
    })
    doc.destroy()
  })

  it('retries a failed body load', async () => {
    const doc = new Y.Doc()
    sourceBodyStatus = 503
    addReadySource(doc, 'source-a', '資料ページ', null)
    const body = '# Retried body'
    sourceBodies.set('source-a', body)
    mountSourcePanel(doc)
    clickSource('資料ページ')
    await act(async () => {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
    })
    await vi.waitFor(() => {
      if (host?.querySelector('[role="alert"]') === null)
        throw new Error('source body has not failed')
    })
    const firstError = host?.querySelector('[role="alert"]')?.textContent
    sourceBodyStatus = 200
    act(() => {
      ;[...(host?.querySelectorAll('button') ?? [])]
        .find((button) => button.textContent === 'もう一度読み込む')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await waitForLoadedBody(body)

    const readOutput = () => ({
      firstError,
      alertAfterRetry: host?.querySelector('[role="alert"]')?.textContent,
      body: readDetailOutput().body,
      fetchCalls: readFetchCalls(),
    })
    expect(readOutput()).toEqual({
      firstError: '!本文を読み込めませんでした。',
      alertAfterRetry: undefined,
      body,
      fetchCalls: [
        {
          url: '/api/articles/article-a/source-bodies/source-a',
          method: 'GET',
        },
        {
          url: '/api/articles/article-a/source-bodies/source-a',
          method: 'GET',
        },
      ],
    })
    doc.destroy()
  })

  it('ignores a late response after switching to another source', async () => {
    const doc = new Y.Doc()
    addReadySource(doc, 'source-a', '資料 A', null)
    addReadySource(doc, 'source-b', '資料 B', null)
    let resolveFirst: ((response: Response) => void) | undefined
    const firstResponse = new Promise<Response>((resolve) => {
      resolveFirst = resolve
    })
    fetchMock.mockImplementationOnce(() => firstResponse)
    sourceBodies.set('source-b', '# Current body')
    mountSourcePanel(doc)
    clickSource('資料 A')
    clickDetailBack()
    clickSource('資料 B')
    await waitForLoadedBody('# Current body')
    await act(async () => {
      resolveFirst?.(
        new Response(
          JSON.stringify({
            article_id: 'article-a',
            source_id: 'source-a',
            body: '# Stale body',
          }),
          { status: 200 },
        ),
      )
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
    })

    const readOutput = () => ({
      selectedTitle: readDetailOutput().title,
      body: readDetailOutput().body,
      fetchCalls: readFetchCalls(),
    })
    expect(readOutput()).toEqual({
      selectedTitle: '資料 B',
      body: '# Current body',
      fetchCalls: [
        {
          url: '/api/articles/article-a/source-bodies/source-a',
          method: 'GET',
        },
        {
          url: '/api/articles/article-a/source-bodies/source-b',
          method: 'GET',
        },
      ],
    })
    doc.destroy()
  })

  it('returns to the source list when another device removes the open source', async () => {
    const doc = new Y.Doc()
    addReadySource(doc, 'source-a', '資料ページ', null)
    mountSourcePanel(doc)
    clickSource('資料ページ')
    await waitForLoadedBody()
    act(() => {
      doc.transact(() => {
        doc.getMap('sources').delete('source-a')
      })
    })
    await act(async () => {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0))
    })
    await vi.waitFor(() => {
      if (host?.querySelector('[aria-label="資料の詳細"]') !== null)
        throw new Error('source detail is still open')
    })

    const readOutput = () => ({
      detail: host?.querySelector('[aria-label="資料の詳細"]')?.textContent,
      emptyMessage: host?.querySelector('p.py-3')?.textContent,
      fetchCalls: readFetchCalls(),
    })
    expect(readOutput()).toEqual({
      detail: undefined,
      emptyMessage:
        '資料はありません。URL やファイルを追加すると、本文を保存します。',
      fetchCalls: [
        {
          url: '/api/articles/article-a/source-bodies/source-a',
          method: 'GET',
        },
      ],
    })
    doc.destroy()
  })

  it('shows the mobile back and close actions in a full-screen detail', async () => {
    const doc = new Y.Doc()
    addReadySource(doc, 'source-a', '資料ページ')
    const onCloseMobilePanel = vi.fn()
    mountSourcePanel(doc, { isMobile: true, onCloseMobilePanel })
    clickSource('資料ページ')
    await waitForLoadedBody()
    const detail = readDetailOutput()
    act(() => {
      ;[...(host?.querySelectorAll('button') ?? [])]
        .find((button) => button.textContent === '閉じる')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })

    const readOutput = () => ({
      back: detail.back,
      close: detail.close,
      onCloseCalls: onCloseMobilePanel.mock.calls.length,
      detailAfterClose: readDetailOutput().title,
    })
    expect(readOutput()).toEqual({
      back: '‹ 資料',
      close: '閉じる',
      onCloseCalls: 1,
      detailAfterClose: undefined,
    })
    doc.destroy()
  })

  it('fits the mobile source URL header at a 320px viewport', async () => {
    const doc = new Y.Doc()
    try {
      await page.viewport(320, 812)
      addReadySource(doc, 'source-a', '資料ページ')
      mountSourcePanel(doc, { isMobile: true })
      clickSource('資料ページ')
      await waitForLoadedBody()

      const readHeaderLayout = () => {
        const header = host?.querySelector<HTMLElement>(
          '[aria-label="資料の詳細"] header',
        )
        const back = header?.querySelector<HTMLButtonElement>('button')
        const link = header?.querySelector<HTMLAnchorElement>('a')
        const close = [...(header?.querySelectorAll('button') ?? [])].find(
          (button) => button.textContent === '閉じる',
        )
        const backBounds = back?.getBoundingClientRect()
        const linkBounds = link?.getBoundingClientRect()
        const closeBounds = close?.getBoundingClientRect()
        const headerBounds = header?.getBoundingClientRect()
        const linkStyle =
          link === null || link === undefined
            ? undefined
            : getComputedStyle(link)
        return {
          backHeight: backBounds === undefined ? undefined : backBounds.height,
          closeHeight:
            closeBounds === undefined ? undefined : closeBounds.height,
          headerGap:
            header === null || header === undefined
              ? undefined
              : getComputedStyle(header).gap,
          horizontalOverflow:
            header === null ||
            header === undefined ||
            backBounds === undefined ||
            closeBounds === undefined ||
            headerBounds === undefined
              ? undefined
              : header.scrollWidth > header.clientWidth ||
                backBounds.left < headerBounds.left ||
                closeBounds.right > headerBounds.right,
          linkFontSize: linkStyle?.fontSize,
          linkHeight: linkBounds === undefined ? undefined : linkBounds.height,
          linkPaddingLeft: linkStyle?.paddingLeft,
          linkPaddingRight: linkStyle?.paddingRight,
          linkVerticalCenterAligned:
            linkBounds === undefined || headerBounds === undefined
              ? undefined
              : Math.abs(
                  linkBounds.top +
                    linkBounds.height / 2 -
                    (headerBounds.top + headerBounds.height / 2),
                ) <= 0.5,
          linkToCloseGap:
            linkBounds === undefined || closeBounds === undefined
              ? undefined
              : closeBounds.left - linkBounds.right,
          spaceAfterBack:
            backBounds === undefined || linkBounds === undefined
              ? undefined
              : linkBounds.left > backBounds.right,
          linkWhiteSpace: linkStyle?.whiteSpace,
        }
      }

      const expectedHeaderLayout = {
        backHeight: 44,
        closeHeight: 44,
        headerGap: '0px',
        horizontalOverflow: false,
        linkFontSize: '14px',
        linkHeight: 44,
        linkPaddingLeft: '10px',
        linkPaddingRight: '10px',
        linkVerticalCenterAligned: true,
        linkToCloseGap: 0,
        spaceAfterBack: true,
        linkWhiteSpace: 'nowrap',
      }
      expect(readHeaderLayout()).toEqual(expectedHeaderLayout)
    } finally {
      doc.destroy()
      await page.viewport(1280, 800)
    }
  })

  it('keeps the mobile header gap when a source has no URL', async () => {
    const doc = new Y.Doc()
    try {
      await page.viewport(320, 812)
      addReadySource(doc, 'source-a', '資料ページ', null)
      mountSourcePanel(doc, { isMobile: true })
      clickSource('資料ページ')
      await waitForLoadedBody()

      const readHeaderLayout = () => {
        const header = host?.querySelector<HTMLElement>(
          '[aria-label="資料の詳細"] header',
        )
        return {
          gap:
            header === null || header === undefined
              ? undefined
              : getComputedStyle(header).gap,
          linkCount: header?.querySelectorAll('a').length,
        }
      }
      const expectedHeaderLayout = { gap: '8px', linkCount: 0 }
      expect(readHeaderLayout()).toEqual(expectedHeaderLayout)
    } finally {
      doc.destroy()
      await page.viewport(1280, 800)
    }
  })

  it('opens an earlier analysis failure as a detail with its saved summary and findings', async () => {
    const doc = new Y.Doc()
    addSource(doc, {
      id: 'source-old',
      kind: 'url',
      title: '資料ページ',
      url: 'https://data.example.invalid/report',
      fileName: null,
      checkedAt: '2026-01-14T00:00:00.000Z',
      status: 'analysisFailed',
      summary: '保存済みの要約です。',
    })._unsafeUnwrap()
    seedFindings(doc, [
      {
        id: 'finding-old',
        sourceId: 'source-old',
        text: '保存済みの要点です。',
        quote: '保存済みの引用です。',
      },
    ])
    mountSourcePanel(doc)
    clickSource('資料ページ')
    await waitForLoadedBody()

    const readOutput = () => ({
      detail: readDetailOutput(),
      fetchCalls: readFetchCalls(),
    })
    expect(readOutput()).toEqual({
      detail: {
        title: '資料ページ',
        metadata: 'data.example.invalid · 取得 2026-01-14',
        summary: '保存済みの要約です。',
        finding: '保存済みの要点です。',
        body: '# Sample heading\n\nSaved Markdown body.',
        back: '‹ 一覧',
        close: undefined,
        link: {
          href: 'https://data.example.invalid/report',
          target: '_blank',
          rel: 'noreferrer',
        },
      },
      fetchCalls: [
        {
          url: '/api/articles/article-a/source-bodies/source-old',
          method: 'GET',
        },
      ],
    })
    doc.destroy()
  })

  it('saves a pasted body while preserving the saved summary, findings, and evidence', async () => {
    const doc = new Y.Doc()
    const claim = 'A checked sentence.'
    getBody(doc).insert(0, claim)
    addSource(doc, {
      id: 'source-a',
      kind: 'url',
      title: '資料ページ',
      url: 'https://data.example.invalid/report',
      fileName: null,
      checkedAt: null,
      status: 'unavailable',
      summary: '保存済みの要約です。',
    })._unsafeUnwrap()
    seedFindings(doc, [
      {
        id: 'finding-a',
        sourceId: 'source-a',
        text: '保存済みの要点です。',
        quote: '保存済みの引用です。',
      },
    ])
    seedEvidence(doc, {
      id: 'evidence-a',
      from: 0,
      to: claim.length,
      claim,
      sourceId: 'source-a',
      quote: '根拠の引用です。',
      verdict: 'supported',
      checkedAt: '2026-01-14T00:00:00.000Z',
    })
    mountSourcePanel(doc)
    const textarea = openPasteField()
    if (!textarea) throw new Error('paste field is not rendered')
    const body = '本文を手動登録します。'
    changeTextarea(textarea, body)
    act(() => {
      ;[...(host?.querySelectorAll('button') ?? [])]
        .find((button) => button.textContent === '本文を登録')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    await settleUi(doc)

    const readOutput = () => ({
      source: listSources(doc).map(({ addedAt, checkedAt, ...item }) => ({
        ...item,
        addedAt: addedAt === null ? null : 'normalized-date',
        checkedAt: checkedAt === null ? null : 'normalized-date',
      })),
      findings: listFindings(doc),
      evidence: listEvidence(doc).map(({ id, sourceId, quote }) => ({
        id,
        sourceId,
        quote,
      })),
      savedBodies,
      fetchCalls: readFetchCalls(),
    })
    expect(readOutput()).toEqual({
      source: [
        {
          id: 'source-a',
          kind: 'url',
          title: '資料ページ',
          url: 'https://data.example.invalid/report',
          fileName: null,
          checkedAt: 'normalized-date',
          publishedAt: null,
          status: 'ready',
          summary: '保存済みの要約です。',
          addedAt: 'normalized-date',
        },
      ],
      findings: [
        {
          id: 'finding-a',
          sourceId: 'source-a',
          text: '保存済みの要点です。',
          quote: '保存済みの引用です。',
        },
      ],
      evidence: [
        {
          id: 'evidence-a',
          sourceId: 'source-a',
          quote: '根拠の引用です。',
        },
      ],
      savedBodies: [body],
      fetchCalls: [
        {
          url: '/api/articles/article-a/source-bodies/source-a',
          method: 'PUT',
        },
      ],
    })
    doc.destroy()
  })
})
