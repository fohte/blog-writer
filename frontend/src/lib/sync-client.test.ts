import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

import { TRASH_RETENTION_MS } from '#article/constants'
import {
  addMemo,
  addSource,
  dismissMemo,
  getBody,
  listFindings,
  listSources,
  moveBlock,
  readBody,
  setBody,
} from '#article/index'
import type { Article, SyncClientOptions } from '#lib/sync-client'
import { createSyncClient } from '#lib/sync-client'
import { markUnsent } from '#lib/sync-client-local-article'
import { createMemoryStorage } from '#test-support/local-storage.test-support.test'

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

function addTitleProposal(doc: Y.Doc, id: string, replacement: string) {
  doc.getMap('titleProposals').set(
    id,
    new Y.Map(
      Object.entries({
        original: 'Old title',
        replacement,
        note: 'A reason.',
        status: 'pending',
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
    ),
  )
}

function addSlugProposal(doc: Y.Doc, id: string, replacement: string) {
  doc.getMap('slugProposals').set(
    id,
    new Y.Map(
      Object.entries({
        original: '',
        replacement,
        note: 'A reason.',
        status: 'pending',
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
    ),
  )
}

function addBodyProposal(
  doc: Y.Doc,
  id: string,
  from: number,
  original: string,
) {
  const position = (index: number, assoc: number): unknown =>
    Y.relativePositionToJSON(
      Y.createRelativePositionFromTypeIndex(getBody(doc), index, assoc),
    )
  doc.getMap('proposals').set(
    id,
    new Y.Map<unknown>(
      Object.entries({
        from: position(from, 1),
        to: position(from + original.length, -1),
        original,
        replacement: 'Replacement',
        note: 'A reason.',
        status: 'pending',
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
    ),
  )
}

class FakePersistence {
  synced = false
  private readonly listeners = new Set<() => void>()

  constructor(docId: string, doc: Y.Doc, storage: Map<string, Uint8Array>) {
    const savedUpdate = storage.get(docId)
    if (savedUpdate) Y.applyUpdate(doc, savedUpdate)
    doc.on('update', () => storage.set(docId, Y.encodeStateAsUpdate(doc)))
    queueMicrotask(() => {
      this.synced = true
      for (const listener of this.listeners) listener()
    })
  }

  on(_event: 'synced', listener: () => void) {
    this.listeners.add(listener)
  }
}

class FakeWebsocketProvider {
  synced = false
  wsconnected = false
  wsconnecting = true
  private readonly statusListeners = new Set<
    (event: { status: 'connected' | 'connecting' | 'disconnected' }) => void
  >()
  private readonly connectionCloseListeners = new Set<() => void>()
  private readonly syncListeners = new Set<(isSynced: boolean) => void>()

  constructor(
    readonly url: string,
    readonly docId: string,
  ) {}

  onStatus(
    listener: (event: {
      status: 'connected' | 'connecting' | 'disconnected'
    }) => void,
  ) {
    this.statusListeners.add(listener)
  }

  onConnectionClose(listener: () => void) {
    this.connectionCloseListeners.add(listener)
  }

  onSync(listener: (isSynced: boolean) => void) {
    this.syncListeners.add(listener)
  }

  emitStatus(status: 'connected' | 'connecting' | 'disconnected') {
    this.wsconnected = status === 'connected'
    this.wsconnecting = status === 'connecting'
    for (const listener of this.statusListeners) listener({ status })
  }

  emitSync(isSynced: boolean) {
    this.synced = isSynced
    for (const listener of this.syncListeners) listener(isSynced)
  }

  emitConnectionClose() {
    for (const listener of this.connectionCloseListeners) listener()
    this.wsconnecting = false
    if (this.wsconnected) {
      this.synced = false
      this.emitStatus('disconnected')
    }
  }

  destroy() {}
}

function combineArticleListSnapshots(
  beforeRestart: Article[],
  afterRestart: Article[],
) {
  return [beforeRestart, afterRestart]
}

const createFixture = (
  savedDocuments = new Map<string, Uint8Array>(),
  unavailableDocIds = new Set<string>(),
  options: Pick<SyncClientOptions, 'checkAccessRedirect'> = {
    checkAccessRedirect: () => Promise.resolve('unreachable'),
  },
  persistenceFailures = new Set<string>(),
) => {
  const providers: FakeWebsocketProvider[] = []
  const providerAttempts = new Map<string, number>()
  const persistenceAttempts = new Map<string, number>()
  const docs: Y.Doc[] = []
  let articleId = '018f0000-0000-7000-8000-000000000001'
  let now = 1_800_000_000_000
  const result = createSyncClient({
    createDoc: () => {
      const doc = new Y.Doc()
      docs.push(doc)
      return doc
    },
    createPersistence: (docId, doc) => {
      persistenceAttempts.set(docId, (persistenceAttempts.get(docId) ?? 0) + 1)
      if (persistenceFailures.has(docId)) throw new Error('storage unavailable')
      return new FakePersistence(docId, doc, savedDocuments)
    },
    createWebsocketProvider: (url, docId) => {
      providerAttempts.set(docId, (providerAttempts.get(docId) ?? 0) + 1)
      if (unavailableDocIds.has(docId)) throw new Error('offline')
      const provider = new FakeWebsocketProvider(url, docId)
      providers.push(provider)
      return provider
    },
    createArticleId: () => articleId,
    now: () => now,
    ...options,
  })

  return {
    client: result._unsafeUnwrap(),
    providers,
    providerAttempts,
    persistenceAttempts,
    docs,
    savedDocuments,
    setArticleId: (id: string) => {
      articleId = id
    },
    setNow: (value: number) => {
      now = value
    },
  }
}

beforeEach(() => {
  vi.stubGlobal('localStorage', createMemoryStorage())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('createSyncClient', () => {
  it('lists valid publication progress from the article index', async () => {
    const entry = new Y.Map<unknown>()
    const publication = {
      destination_id: 'sample-site',
      pull_number: 14,
      pull_url: 'https://github.com/example/blog/pull/14',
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
      stage: 'ci_wait',
      checks_done: 2,
      checks_total: 4,
      waiting_for_generated_commits: false,
      failure: null,
    }
    entry.set('createdAt', 1_800_000_000_000)
    entry.set('title', 'Sample article')
    entry.set('publication', publication)
    const index = new Y.Doc()
    index.getMap<Y.Map<unknown>>('articles').set('sample-article', entry)
    const storage = new Map([['article-index', Y.encodeStateAsUpdate(index)]])
    index.destroy()
    const { client } = createFixture(storage)
    await client.start()

    expect(client.listArticles()).toEqual([
      {
        id: 'sample-article',
        createdAt: 1_800_000_000_000,
        title: 'Sample article',
        publication,
      },
    ])
    client.destroy()
  })

  it('restores indexed articles and opens a websocket for each document at startup', async () => {
    const storage = new Map<string, Uint8Array>()
    const savedIndex = new Y.Doc()
    const entry = new Y.Map<unknown>()
    entry.set('createdAt', 1_800_000_000_000)
    entry.set('syncFilePath', 'notes/sample.md')
    entry.set('syncFileHash', 'sample-hash')
    entry.set('syncFileStatus', 'external_changed')
    savedIndex
      .getMap<Y.Map<unknown>>('articles')
      .set('018f0000-0000-7000-8000-000000000001', entry)
    storage.set('article-index', Y.encodeStateAsUpdate(savedIndex))
    savedIndex.destroy()

    const { client, providers } = createFixture(storage)
    const startResult = await client.start().match(
      () => 'started',
      (error) => error.message,
    )
    await Promise.resolve()

    const readStartupOutput = () => [
      startResult,
      client.listArticles(),
      providers.map(({ docId, url }) => ({ docId, url })),
    ]

    expect(readStartupOutput()).toEqual([
      'started',
      [
        {
          id: '018f0000-0000-7000-8000-000000000001',
          createdAt: 1_800_000_000_000,
          title: 'Untitled article',
          syncFilePath: 'notes/sample.md',
          syncFileHash: 'sample-hash',
          syncFileStatus: 'external_changed',
        },
      ],
      [
        {
          docId: 'article-index',
          url: 'ws://localhost/api/sync',
        },
        {
          docId: '018f0000-0000-7000-8000-000000000001',
          url: 'ws://localhost/api/sync',
        },
      ],
    ])
    client.destroy()
  })

  it('creates an article with a nested entry and opens its document', async () => {
    const { client, providers, savedDocuments, setArticleId, setNow } =
      createFixture()
    const id = '018f0000-0000-7000-8000-000000000002'
    setArticleId(id)
    setNow(1_800_000_000_001)
    const createResult = client.createArticle()._unsafeUnwrap()
    await Promise.resolve()
    const readArticleOutput = () => [
      createResult,
      client.listArticles(),
      providers.some((provider) => provider.docId === id),
    ]

    expect(readArticleOutput()).toEqual([
      { id, createdAt: 1_800_000_000_001, title: 'Untitled article' },
      [{ id, createdAt: 1_800_000_000_001, title: 'Untitled article' }],
      true,
    ])
    client.destroy()

    const restored = createFixture(savedDocuments)
    await restored.client.start()
    expect(restored.client.listArticles()).toEqual([
      { id, createdAt: 1_800_000_000_001, title: 'Untitled article' },
    ])
    restored.client.destroy()
  })

  it('keeps article titles in the index document instead of the article document', () => {
    const { client } = createFixture()
    const article = client.createArticle()._unsafeUnwrap()
    const articleDoc = client.openDocument(article.id)._unsafeUnwrap()
    client.updateArticleTitle(article.id, 'A revised title')._unsafeUnwrap()

    const readTitleOutput = () => ({
      articles: client.listArticles(),
      articleDocumentHasTitle: articleDoc.share.has('title'),
    })
    expect(readTitleOutput()).toEqual({
      articles: [
        {
          id: article.id,
          createdAt: article.createdAt,
          updatedAt: article.createdAt,
          title: 'A revised title',
        },
      ],
      articleDocumentHasTitle: false,
    })
    client.destroy()
  })

  it('records local edits at most once a minute', () => {
    const { client, setNow } = createFixture()
    const article = client.createArticle()._unsafeUnwrap()
    const body = client.openDocument(article.id)._unsafeUnwrap().getText('body')
    const readUpdatedAt = () => client.listArticles()[0]?.updatedAt
    const start = 1_800_000_100_000
    const updatedAtAfter = (now: number, edit: () => void) => {
      setNow(now)
      edit()
      return readUpdatedAt()
    }
    const insert = () => {
      body.insert(0, 'x')
    }

    const readEditTimes = () => ({
      beforeEditing: readUpdatedAt(),
      firstEdit: updatedAtAfter(start, insert),
      withinTheMinute: updatedAtAfter(start + 59_999, insert),
      afterTheMinute: updatedAtAfter(start + 60_000, insert),
      titleEdit: updatedAtAfter(start + 120_000, () => {
        client.updateArticleTitle(article.id, 'A revised title')._unsafeUnwrap()
      }),
    })
    expect(readEditTimes()).toEqual({
      beforeEditing: undefined,
      firstEdit: start,
      withinTheMinute: start,
      afterTheMinute: start + 60_000,
      titleEdit: start + 120_000,
    })
    client.destroy()
  })

  it('keeps the edit time after a restart', () => {
    const { client, savedDocuments } = createFixture()
    const article = client.createArticle()._unsafeUnwrap()
    client
      .openDocument(article.id)
      ._unsafeUnwrap()
      .getText('body')
      .insert(0, 'x')
    client.destroy()

    const restored = createFixture(savedDocuments)

    expect(restored.client.listArticles()).toEqual([
      { ...article, updatedAt: article.createdAt },
    ])
    restored.client.destroy()
  })

  it('does not count a change received from elsewhere as a local edit', () => {
    const { client } = createFixture()
    const article = client.createArticle()._unsafeUnwrap()
    const peer = new Y.Doc()
    peer.getText('body').insert(0, 'Written on another device')

    Y.applyUpdate(
      client.openDocument(article.id)._unsafeUnwrap(),
      Y.encodeStateAsUpdate(peer),
    )

    expect(client.listArticles()).toEqual([article])
    peer.destroy()
    client.destroy()
  })

  it('replaces shared content for one destination and pull request', () => {
    const { client } = createFixture()
    const article = client.createArticle()._unsafeUnwrap()
    const doc = client.openDocument(article.id)._unsafeUnwrap()
    const originalContent = 'title: Sample article\n\nShared body'
    const replacementContent = 'title: Sample article\n\nRevised body'
    client
      .recordSharedArticle(
        article.id,
        'destination-a',
        'https://example.test/pull/12',
        originalContent,
      )
      ._unsafeUnwrap()
    client
      .recordSharedArticle(
        article.id,
        'destination-a',
        null,
        'title: Sample article\n\nMerged body',
      )
      ._unsafeUnwrap()
    client
      .recordSharedArticle(
        article.id,
        'destination-b',
        'https://example.test/pull/12',
        'title: Sample article\n\nAnother destination',
      )
      ._unsafeUnwrap()
    client
      .recordSharedArticle(
        article.id,
        'destination-a',
        'https://example.test/pull/12',
        replacementContent,
      )
      ._unsafeUnwrap()

    const readOutput = () => ({
      records: Object.fromEntries(doc.getMap<string>('lastSharedArticles')),
    })
    expect(readOutput()).toEqual({
      records: {
        '["destination-a",null]': 'title: Sample article\n\nMerged body',
        '["destination-a","https://example.test/pull/12"]': replacementContent,
        '["destination-b","https://example.test/pull/12"]':
          'title: Sample article\n\nAnother destination',
      },
    })
    client.destroy()
  })

  it('does not change the document when shared content is recorded twice', () => {
    const { client } = createFixture()
    const article = client.createArticle()._unsafeUnwrap()
    const doc = client.openDocument(article.id)._unsafeUnwrap()
    let updateCount = 0
    doc.on('update', () => {
      updateCount += 1
    })
    const record = () => {
      client
        .recordSharedArticle(
          article.id,
          'destination-a',
          'https://example.test/pull/12',
          'title: Sample article\n\nShared body',
        )
        ._unsafeUnwrap()
    }

    record()
    record()

    const readOutput = () => ({
      updateCount,
      record: Object.fromEntries(doc.getMap<string>('lastSharedArticles')),
    })
    expect(readOutput()).toEqual({
      updateCount: 1,
      record: {
        '["destination-a","https://example.test/pull/12"]':
          'title: Sample article\n\nShared body',
      },
    })
    client.destroy()
  })

  it('keeps shared content out of the article edit time', () => {
    const { client, setNow } = createFixture()
    const article = client.createArticle()._unsafeUnwrap()
    const doc = client.openDocument(article.id)._unsafeUnwrap()
    const editedAt = article.createdAt + 5_000
    setNow(editedAt)
    client
      .recordSharedArticle(
        article.id,
        'destination-a',
        null,
        'title: Sample article\n\nShared body',
      )
      ._unsafeUnwrap()
    const updatedAtAfterRecord = client.listArticles()[0]?.updatedAt
    doc.getText('body').insert(0, 'Edited ')

    const readOutput = () => ({
      updatedAtAfterRecord,
      updatedAtAfterBodyEdit: client.listArticles()[0]?.updatedAt,
    })
    expect(readOutput()).toEqual({
      updatedAtAfterRecord: undefined,
      updatedAtAfterBodyEdit: editedAt,
    })
    client.destroy()
  })

  it('restores shared content in another sync client', async () => {
    const storage = new Map<string, Uint8Array>()
    const original = createFixture(storage)
    const article = original.client.createArticle()._unsafeUnwrap()
    original.client
      .recordSharedArticle(
        article.id,
        'destination-a',
        'https://example.test/pull/12',
        'title: Sample article\n\nShared body',
      )
      ._unsafeUnwrap()
    const restored = createFixture(storage)
    await restored.client.start()
    const doc = restored.client.openDocument(article.id)._unsafeUnwrap()

    expect(
      Object.fromEntries(doc.getMap<string>('lastSharedArticles')),
    ).toEqual({
      '["destination-a","https://example.test/pull/12"]':
        'title: Sample article\n\nShared body',
    })
    original.client.destroy()
    restored.client.destroy()
  })

  it('duplicates an article without its research, proposals, or publishing targets', async () => {
    const { client, providers, setArticleId, setNow } = createFixture()
    const sourceId = '018f0000-0000-7000-8000-000000000002'
    const copyId = '018f0000-0000-7000-8000-000000000003'
    setArticleId(sourceId)
    client.createArticle()._unsafeUnwrap()
    await Promise.resolve()
    const provider = providers.at(-1)
    provider?.emitStatus('connected')
    provider?.emitSync(true)
    const sourceDoc = client.openDocument(sourceId)._unsafeUnwrap()
    setBody(sourceDoc, 'A paragraph.\n')
    const proposal = new Y.Map<unknown>()
    proposal.set(
      'from',
      Y.relativePositionToJSON(
        Y.createRelativePositionFromTypeIndex(sourceDoc.getText('body'), 0, 1),
      ),
    )
    proposal.set(
      'to',
      Y.relativePositionToJSON(
        Y.createRelativePositionFromTypeIndex(
          sourceDoc.getText('body'),
          'A paragraph.'.length,
          -1,
        ),
      ),
    )
    proposal.set('original', 'A paragraph.')
    proposal.set('replacement', 'A paragraph with a revision.')
    proposal.set('note', 'Clarify the sentence.')
    proposal.set('status', 'pending')
    proposal.set('createdAt', '2026-12-01T00:00:00.000Z')
    sourceDoc.getMap<Y.Map<unknown>>('proposals').set('proposal-a', proposal)
    sourceDoc.getMap('titleProposals').set('title-proposal-a', new Y.Map())
    sourceDoc.getMap('slugProposals').set('slug-proposal-a', new Y.Map())
    sourceDoc.getMap('premise').set('audience', 'Gardeners')
    addSource(sourceDoc, {
      id: 'source-a',
      kind: 'url',
      title: 'Example source',
      url: 'https://example.invalid/report',
      fileName: null,
      checkedAt: '2026-02-01T00:00:00.000Z',
      summary: 'A source summary.',
    })._unsafeUnwrap()
    seedFindings(sourceDoc, [
      {
        id: 'finding-a',
        sourceId: 'source-a',
        text: 'A key point.',
        quote: 'A quotation.',
      },
    ])
    seedEvidence(sourceDoc, {
      id: 'evidence-a',
      from: 0,
      to: 1,
      claim: 'A',
      sourceId: 'source-a',
      quote: 'A quotation.',
      verdict: 'supported',
      checkedAt: '2026-02-01T00:00:00.000Z',
    })
    client.updateArticleTitle(sourceId, 'A garden article')._unsafeUnwrap()
    client
      .updateArticleExportSettings(sourceId, { exportSlug: 'a-garden-article' })
      ._unsafeUnwrap()
    client
      .recordSharedArticle(
        sourceId,
        'destination-a',
        'https://example.test/pull/12',
        'title: A garden article\n\nA paragraph.',
      )
      ._unsafeUnwrap()
    setArticleId(copyId)
    setNow(1_800_000_100_000)

    const copy = (await client.duplicateArticle(sourceId))._unsafeUnwrap()
    const copyDoc = client.openDocument(copyId)._unsafeUnwrap()
    const articles = client.listArticles()
    const copiedBody = readBody(copyDoc)
    const copiedPremise = Object.fromEntries(copyDoc.getMap('premise'))
    const copiedSources = listSources(copyDoc)
    const copiedFindings = listFindings(copyDoc)
    const copiedEvidenceIds = [...copyDoc.getMap('evidence').keys()]
    const copiedProposalIds = [...copyDoc.getMap('proposals').keys()]
    const copiedTitleProposalIds = [...copyDoc.getMap('titleProposals').keys()]
    const copiedSlugProposalIds = [...copyDoc.getMap('slugProposals').keys()]
    const copiedSharedArticles = Object.fromEntries(
      copyDoc.getMap('lastSharedArticles'),
    )
    setBody(copyDoc, 'An edited copy.\n')

    const readOutput = () => ({
      copy,
      articles,
      copiedBody,
      copiedPremise,
      copiedSources,
      copiedFindings,
      copiedEvidenceIds,
      copiedProposalIds,
      copiedTitleProposalIds,
      copiedSlugProposalIds,
      copiedSharedArticles,
      sourceBodyAfterEditingCopy: readBody(sourceDoc),
    })
    expect(readOutput()).toEqual({
      copy: {
        id: copyId,
        createdAt: 1_800_000_100_000,
        title: 'A garden article のコピー',
      },
      articles: [
        {
          id: sourceId,
          createdAt: 1_800_000_000_000,
          updatedAt: 1_800_000_000_000,
          title: 'A garden article',
          exportSlug: 'a-garden-article',
        },
        {
          id: copyId,
          createdAt: 1_800_000_100_000,
          title: 'A garden article のコピー',
        },
      ],
      copiedBody: 'A paragraph.\n',
      copiedPremise: { audience: 'Gardeners' },
      copiedSources: [],
      copiedFindings: [],
      copiedEvidenceIds: [],
      copiedProposalIds: [],
      copiedTitleProposalIds: [],
      copiedSlugProposalIds: [],
      copiedSharedArticles: {},
      sourceBodyAfterEditingCopy: 'A paragraph.\n',
    })
    client.destroy()
  })

  const indexedSource = {
    id: '018f0000-0000-7000-8000-000000000002',
    createdAt: 1_800_000_000_000,
    title: 'Sample article',
  }
  const indexedCopyId = '018f0000-0000-7000-8000-000000000003'

  /** A client knowing an article from the index, holding at most `localBody` of it. */
  const createIndexedSource = ({
    localBody,
    unavailableDocIds,
  }: {
    localBody?: string | undefined
    unavailableDocIds?: Set<string>
  } = {}) => {
    const index = new Y.Doc()
    index.getMap<Y.Map<unknown>>('articles').set(
      indexedSource.id,
      new Y.Map<unknown>([
        ['createdAt', indexedSource.createdAt],
        ['title', indexedSource.title],
      ]),
    )
    const saved = new Map([['article-index', Y.encodeStateAsUpdate(index)]])
    index.destroy()
    if (localBody !== undefined) {
      const local = new Y.Doc()
      setBody(local, localBody)
      saved.set(indexedSource.id, Y.encodeStateAsUpdate(local))
      local.destroy()
    }
    const fixture = createFixture(saved, unavailableDocIds)
    fixture.setArticleId(indexedCopyId)
    return fixture
  }

  const receiveFromServer = (doc: Y.Doc, body: string) => {
    const server = new Y.Doc()
    Y.applyUpdate(server, Y.encodeStateAsUpdate(doc))
    setBody(server, body)
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(server), 'server')
    server.destroy()
  }

  /** Runs every pending continuation, so a duplication that does not wait is over. */
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

  it.each([
    ['nothing of it is on this device', undefined, 'A paragraph.\n'],
    ['an older body is on this device', 'An old one.\n', 'A paragraph.\n'],
    ['it is empty on the server', undefined, ''],
  ])(
    'duplicates an article after receiving it from the server when %s',
    async (_name, localBody, serverBody) => {
      const { client, providers } = createIndexedSource({ localBody })

      const result = client.duplicateArticle(indexedSource.id)
      await flush()
      const provider = providers.find(({ docId }) => docId === indexedSource.id)
      provider?.emitStatus('connected')
      await flush()
      const articlesWhileArriving = client.listArticles()
      receiveFromServer(
        client.openDocument(indexedSource.id)._unsafeUnwrap(),
        serverBody,
      )
      provider?.emitSync(true)
      const copy = (await result)._unsafeUnwrap()

      const readOutput = () => ({
        articlesWhileArriving,
        articles: client.listArticles(),
        copiedBody: readBody(client.openDocument(copy.id)._unsafeUnwrap()),
      })
      expect(readOutput()).toEqual({
        articlesWhileArriving: [indexedSource],
        articles: [
          indexedSource,
          {
            id: indexedCopyId,
            createdAt: 1_800_000_000_000,
            title: 'Sample article のコピー',
          },
        ],
        copiedBody: serverBody,
      })
      client.destroy()
    },
  )

  it.each([
    ['the connection closes while waiting', new Set<string>()],
    ['the connection cannot be set up', new Set([indexedSource.id])],
  ])(
    'does not duplicate an article missing from this device when %s',
    async (_name, unavailableDocIds) => {
      const { client, providers } = createIndexedSource({ unavailableDocIds })

      const result = client.duplicateArticle(indexedSource.id)
      await flush()
      providers
        .find(({ docId }) => docId === indexedSource.id)
        ?.emitConnectionClose()
      const error = (await result)._unsafeUnwrapErr().message

      const readOutput = () => ({ error, articles: client.listArticles() })
      expect(readOutput()).toEqual({
        error: 'The article is not ready to copy',
        articles: [indexedSource],
      })
      client.destroy()
    },
  )

  it.each([
    ['a body', 'A paragraph.\n'],
    ['only a title', ''],
  ])('duplicates an offline article holding %s', async (_name, body) => {
    const { client, providers, setArticleId } = createFixture()
    const article = client.createArticle()._unsafeUnwrap()
    if (body) setBody(client.openDocument(article.id)._unsafeUnwrap(), body)
    await Promise.resolve()
    providers.at(-1)?.emitConnectionClose()
    const copyId = '018f0000-0000-7000-8000-000000000003'
    setArticleId(copyId)

    const copy = (await client.duplicateArticle(article.id))._unsafeUnwrap()

    const readOutput = () => ({
      copy,
      copiedBody: readBody(client.openDocument(copyId)._unsafeUnwrap()),
    })
    expect(readOutput()).toEqual({
      copy: {
        id: copyId,
        createdAt: article.createdAt,
        title: 'Untitled article のコピー',
      },
      copiedBody: body,
    })
    client.destroy()
  })

  it('summarizes the memos and body of a synced article', async () => {
    const { client, providers } = createFixture()
    const article = client.createArticle()._unsafeUnwrap()
    await Promise.resolve()
    const provider = providers.at(-1)
    provider?.emitStatus('connected')
    provider?.emitSync(true)
    const doc = client.openDocument(article.id)._unsafeUnwrap()
    setBody(doc, '# A heading\n\nA paragraph.\n')
    addMemo(doc, { id: 'memo-a', text: 'A note', order: 0 })._unsafeUnwrap()
    addMemo(doc, { id: 'memo-b', text: 'A note', order: 1 })._unsafeUnwrap()
    addMemo(doc, { id: 'memo-c', text: 'A note', order: 2 })._unsafeUnwrap()
    addMemo(doc, { id: 'memo-d', text: 'A note', order: 3 })._unsafeUnwrap()
    dismissMemo(doc, 'memo-c')._unsafeUnwrap()
    doc
      .getMap<Y.Map<unknown>>('memos')
      .get('memo-d')
      ?.set('adoptedTo', { legacy: 'stored position' })

    expect(client.getArticleSummary(article.id)).toEqual({
      memoCount: 3,
      bodyIsEmpty: false,
      proposalCount: 0,
    })
    client.destroy()
  })

  it('counts paired metadata once and adds slug-only suggestions', async () => {
    const { client, providers } = createFixture()
    const article = client.createArticle()._unsafeUnwrap()
    await Promise.resolve()
    const provider = providers.at(-1)
    provider?.emitStatus('connected')
    provider?.emitSync(true)
    const doc = client.openDocument(article.id)._unsafeUnwrap()
    setBody(doc, 'First sentence. Second sentence.')
    addTitleProposal(doc, 'new-title', 'A better title')
    addTitleProposal(doc, 'current-title', article.title)
    addTitleProposal(doc, 'paired-title', 'A paired title')
    addSlugProposal(doc, 'paired-title', 'paired-slug')
    addSlugProposal(doc, 'slug-only', 'standalone-slug')
    addSlugProposal(doc, 'current-slug', '')
    addBodyProposal(doc, 'applicable', 0, 'First')
    addBodyProposal(doc, 'overlapping', 0, 'First sentence.')
    addBodyProposal(doc, 'separate', 16, 'Second')
    addBodyProposal(doc, 'rewritten', 23, 'paragraph')

    expect(client.getArticleSummary(article.id)).toEqual({
      memoCount: 0,
      bodyIsEmpty: false,
      proposalCount: 5,
    })
    expect(client.getArticleSummary(article.id, true)).toEqual({
      memoCount: 0,
      bodyIsEmpty: false,
      proposalCount: 4,
    })
    client.destroy()
  })

  it('treats a whitespace-only body as empty from the local copy while offline', async () => {
    const { client, providers } = createFixture()
    const article = client.createArticle()._unsafeUnwrap()
    await Promise.resolve()
    providers.at(-1)?.emitConnectionClose()
    setBody(client.openDocument(article.id)._unsafeUnwrap(), ' \n')

    expect(client.getArticleSummary(article.id)).toEqual({
      memoCount: 0,
      bodyIsEmpty: true,
      proposalCount: 0,
    })
    client.destroy()
  })

  it.each([
    ['its local copy has not loaded', false],
    ['it is still arriving from the server', true],
  ])(
    'has no summary for an article while %s',
    async (_name, localCopyLoaded) => {
      const { client } = createFixture()
      const article = client.createArticle()._unsafeUnwrap()
      if (localCopyLoaded) await Promise.resolve()

      expect(client.getArticleSummary(article.id)).toBeUndefined()
      client.destroy()
    },
  )

  it('keeps a trashed article across a restart until it is restored', () => {
    const { client, savedDocuments, setNow } = createFixture()
    const article = client.createArticle()._unsafeUnwrap()
    setNow(1_800_000_100_000)
    client.trashArticle(article.id)._unsafeUnwrap()
    client.destroy()

    const restarted = createFixture(savedDocuments)
    const afterRestart = restarted.client.listArticles()
    restarted.client.restoreArticle(article.id)._unsafeUnwrap()

    const readOutput = () => ({
      afterRestart,
      afterRestore: restarted.client.listArticles(),
    })
    expect(readOutput()).toEqual({
      afterRestart: [
        {
          id: article.id,
          createdAt: article.createdAt,
          trashedAt: 1_800_000_100_000,
          title: 'Untitled article',
        },
      ],
      afterRestore: [article],
    })
    restarted.client.destroy()
  })

  it.each([
    ['opens and lists a trashed article before it expires', -1, true],
    ['stops opening and listing a trashed article once it expires', 0, false],
  ])('%s', async (_name, offset, available) => {
    const { client, savedDocuments } = createFixture()
    const article = client.createArticle()._unsafeUnwrap()
    client.trashArticle(article.id)._unsafeUnwrap()
    client.destroy()

    const restarted = createFixture(savedDocuments)
    const trashedAt = article.createdAt
    restarted.setNow(trashedAt + TRASH_RETENTION_MS + offset)
    await restarted.client.start()

    const readOutput = () => ({
      articles: restarted.client.listArticles(),
      openedDocuments: restarted.providerAttempts.has(article.id),
    })
    expect(readOutput()).toEqual({
      articles: available
        ? [
            {
              id: article.id,
              createdAt: article.createdAt,
              trashedAt,
              title: 'Untitled article',
            },
          ]
        : [],
      openedDocuments: available,
    })
    restarted.client.destroy()
  })

  it('persists export settings on the article index entry', async () => {
    const { client, savedDocuments } = createFixture()
    const article = client.createArticle()._unsafeUnwrap()
    client
      .updateArticleExportSettings(article.id, {
        exportDestinationId: 'sample-site',
        exportSlug: 'sample-post',
        exportFrontmatter: 'title: "Sample article"',
      })
      ._unsafeUnwrap()

    const beforeRestart = client.listArticles()
    const expectedArticles = [
      {
        id: article.id,
        createdAt: article.createdAt,
        title: article.title,
        exportDestinationId: 'sample-site',
        exportSlug: 'sample-post',
        exportFrontmatter: 'title: "Sample article"',
      },
    ]
    client.destroy()

    const restored = createFixture(savedDocuments)
    await restored.client.start()
    const afterRestart = restored.client.listArticles()
    expect(combineArticleListSnapshots(beforeRestart, afterRestart)).toEqual([
      expectedArticles,
      expectedArticles,
    ])
    restored.client.destroy()
  })

  it('keeps a provider creation error visible after an article title changes', async () => {
    const articleId = 'article-provider-unavailable'
    const savedIndex = new Y.Doc()
    const articleEntry = new Y.Map<unknown>()
    articleEntry.set('createdAt', 1_800_000_000_000)
    articleEntry.set('title', 'Untitled article')
    savedIndex.getMap<Y.Map<unknown>>('articles').set(articleId, articleEntry)
    const savedDocuments = new Map<string, Uint8Array>([
      ['article-index', Y.encodeStateAsUpdate(savedIndex)],
    ])
    savedIndex.destroy()
    const { client, providerAttempts } = createFixture(
      savedDocuments,
      new Set([articleId]),
    )
    const startResult = await client.start().match(
      () => 'started',
      (error) => error.message,
    )
    await Promise.resolve()
    const errorBeforeTitleChange = client.getError()?.message ?? null
    client.updateArticleTitle(articleId, 'A revised title')._unsafeUnwrap()

    const readProviderErrorOutput = () => ({
      startResult,
      errorBeforeTitleChange,
      errorAfterTitleChange: client.getError()?.message ?? null,
      failedArticleProviderAttempts: providerAttempts.get(articleId) ?? 0,
      article: client.listArticles(),
    })
    expect(readProviderErrorOutput()).toEqual({
      startResult: 'started',
      errorBeforeTitleChange: 'Failed to initialize document synchronization',
      errorAfterTitleChange: 'Failed to initialize document synchronization',
      failedArticleProviderAttempts: 1,
      article: [
        {
          id: articleId,
          createdAt: 1_800_000_000_000,
          updatedAt: 1_800_000_000_000,
          title: 'A revised title',
        },
      ],
    })
    client.destroy()
  })

  it('keeps a synchronous persistence initialization error visible without retrying', () => {
    const articleId = 'article-persistence-unavailable'
    const { client, persistenceAttempts } = createFixture(
      new Map(),
      new Set(),
      { checkAccessRedirect: () => Promise.resolve('unreachable') },
      new Set([articleId]),
    )
    const firstOpenResult = client.openDocument(articleId).match(
      () => 'opened',
      (error) => error.message,
    )
    const errorAfterFirstOpen = client.getError()?.message ?? null
    const secondOpenResult = client.openDocument(articleId).match(
      () => 'opened',
      (error) => error.message,
    )

    const readInitializationFailureOutput = () => ({
      firstOpenResult,
      errorAfterFirstOpen,
      secondOpenResult,
      errorAfterSecondOpen: client.getError()?.message ?? null,
      persistenceAttempts: persistenceAttempts.get(articleId) ?? 0,
    })
    expect(readInitializationFailureOutput()).toEqual({
      firstOpenResult: 'Failed to initialize document synchronization',
      errorAfterFirstOpen: 'Failed to initialize document synchronization',
      secondOpenResult: 'Failed to initialize document synchronization',
      errorAfterSecondOpen: 'Failed to initialize document synchronization',
      persistenceAttempts: 1,
    })
    client.destroy()
  })

  it('repairs a remote deletion when a move record arrives before the editor opens', async () => {
    const articleId = '018f0000-0000-7000-8000-000000000003'
    const baseline = new Y.Doc()
    baseline.clientID = 71
    const scenarioMarkdown =
      '## Cedar\na1\n## Fjord\nmaple maple\n## Vista\nz9\n'
    setBody(baseline, scenarioMarkdown)

    const offlineEditor = new Y.Doc()
    offlineEditor.clientID = 73
    Y.applyUpdate(offlineEditor, Y.encodeStateAsUpdate(baseline))
    const offlineBody = offlineEditor.getText('body')
    offlineBody.insert(offlineBody.toJSON().indexOf('maple') + 5, 'xy')
    offlineBody.delete(offlineBody.toJSON().lastIndexOf('ple'), 3)

    const mover = new Y.Doc()
    mover.clientID = 72
    Y.applyUpdate(mover, Y.encodeStateAsUpdate(baseline))
    moveBlock(mover, {
      from: scenarioMarkdown.indexOf('## Fjord\n'),
      destination: scenarioMarkdown.length,
    })._unsafeUnwrap()
    const moveUpdate = Y.encodeStateAsUpdate(
      mover,
      Y.encodeStateVector(baseline),
    )

    const savedDocuments = new Map([
      [articleId, Y.encodeStateAsUpdate(offlineEditor)],
    ])
    const { client } = createFixture(savedDocuments)
    await client.start()
    const openedDoc = client.openDocument(articleId)._unsafeUnwrap()
    Y.applyUpdate(openedDoc, moveUpdate, 'remote-move')

    const readMoveOutput = () => ({
      body: readBody(openedDoc),
      acknowledgements: openedDoc.getMap('move-acks').size,
    })
    expect(readMoveOutput()).toEqual({
      body: '## Cedar\na1\nxy## Vista\nz9\n\n## Fjord\nmaple ma\n',
      acknowledgements: 1,
    })

    client.destroy()
    baseline.destroy()
    mover.destroy()
    offlineEditor.destroy()
  })

  it.each<
    [string, (provider: FakeWebsocketProvider | undefined) => void, boolean]
  >([
    [
      'recorded on this device',
      () => {
        markUnsent('sample-article')
      },
      true,
    ],
    [
      'received by this tab but not recorded yet',
      (provider) => {
        provider?.emitStatus('connected')
        provider?.emitSync(true)
      },
      true,
    ],
    ['neither recorded nor received', () => {}, false],
  ])(
    'decides whether an article %s has content',
    async (_name, arrange, expected) => {
      const { client, providers } = createFixture()
      client.openDocument('sample-article')
      await Promise.resolve()
      arrange(providers.at(-1))

      expect(client.hasContent('sample-article')).toEqual(expected)
      client.destroy()
    },
  )

  it('updates document status across a connection and failed reconnect', async () => {
    const { client, providers } = createFixture()
    await client.start()
    const created = client.createArticle()._unsafeUnwrap()
    const states = [client.getStatus(created.id)]
    await Promise.resolve()
    const provider = providers.find(({ docId }) => docId === created.id)
    provider?.emitStatus('connecting')
    states.push(client.getStatus(created.id))
    provider?.emitStatus('connected')
    provider?.emitSync(true)
    states.push(client.getStatus(created.id))
    provider?.emitConnectionClose()
    states.push(client.getStatus(created.id))
    provider?.emitStatus('connecting')
    states.push(client.getStatus(created.id))
    provider?.emitConnectionClose()
    states.push(client.getStatus(created.id))

    expect(states).toEqual([
      'unsynced',
      'syncing',
      'synced',
      'unsynced',
      'unsynced',
      'unsynced',
    ])
    client.destroy()
  })

  it('records the last time a document was in sync and notifies only when the minute changes', async () => {
    const { client, providers, setNow } = createFixture()
    const startedAt = 1_800_000_000_000
    await client.start()
    const created = client.createArticle()._unsafeUnwrap()
    await Promise.resolve()
    const provider = providers.find(({ docId }) => docId === created.id)
    const body = client.openDocument(created.id)._unsafeUnwrap().getText('body')
    let notifications = 0
    const readings = [
      { syncedAt: client.getSyncedAt(created.id), notifications },
    ]
    const unsubscribe = client.subscribe(() => {
      notifications += 1
    })
    const read = () => {
      readings.push({ syncedAt: client.getSyncedAt(created.id), notifications })
    }
    const editAt = (time: number) => {
      setNow(time)
      body.insert(0, 'a')
      read()
    }

    setNow(startedAt + 1_000)
    // Records the edit time now so its index write stays out of the count below.
    body.insert(0, 'a')
    provider?.emitStatus('connected')
    provider?.emitSync(true)
    notifications = 0
    read()
    editAt(startedAt + 30_000)
    editAt(startedAt + 60_000)
    unsubscribe()
    provider?.emitConnectionClose()
    editAt(startedAt + 120_000)
    setNow(startedAt + 180_000)
    provider?.emitStatus('connected')
    provider?.emitSync(true)
    read()

    expect(readings).toEqual([
      { syncedAt: undefined, notifications: 0 },
      { syncedAt: startedAt + 1_000, notifications: 0 },
      { syncedAt: startedAt + 30_000, notifications: 0 },
      { syncedAt: startedAt + 60_000, notifications: 1 },
      { syncedAt: startedAt + 60_000, notifications: 1 },
      { syncedAt: startedAt + 180_000, notifications: 1 },
    ])
    client.destroy()
  })

  it('marks a document unsynced when its first connection attempt closes', async () => {
    const { client, providers } = createFixture()
    await client.start()
    const created = client.createArticle()._unsafeUnwrap()
    await Promise.resolve()
    const provider = providers.find(({ docId }) => docId === created.id)
    const states = [client.getStatus(created.id)]
    provider?.emitConnectionClose()
    states.push(client.getStatus(created.id))

    expect(states).toEqual(['syncing', 'unsynced'])
    client.destroy()
  })

  const opaqueRedirectResponse = () => {
    const response = new Response()
    Object.defineProperties(response, {
      type: { value: 'opaqueredirect' },
      status: { value: 0 },
    })
    return response
  }

  const responseWithRedirectMetadata = () => {
    const response = new Response(null, { status: 302 })
    Object.defineProperty(response, 'redirected', { value: true })
    return response
  }

  it.each([
    {
      scenario: 'Access redirects to its login page',
      response: opaqueRedirectResponse(),
      expectedAuthentication: true,
    },
    {
      scenario: 'a visible redirect status is not an opaque redirect',
      response: responseWithRedirectMetadata(),
      expectedAuthentication: false,
    },
    {
      scenario: 'the network request cannot reach the server',
      response: undefined,
      expectedAuthentication: false,
    },
  ])(
    'distinguishes login expiry when $scenario',
    async ({ response, expectedAuthentication }) => {
      const requests: { url: string; options: RequestInit | undefined }[] = []
      const fetchMock = vi.fn((input: URL, init?: RequestInit) => {
        requests.push({ url: input.href, options: init })
        return response === undefined
          ? Promise.reject(new TypeError('offline'))
          : Promise.resolve(response)
      })
      vi.stubGlobal('fetch', fetchMock)
      const { client, providers } = createFixture(new Map(), new Set(), {})
      await client.start()
      const article = client.createArticle()._unsafeUnwrap()
      await Promise.resolve()
      const provider = providers.find(({ docId }) => docId === article.id)

      provider?.emitConnectionClose()
      await new Promise((resolve) => setTimeout(resolve, 0))

      const readAuthenticationOutput = () => ({
        requiresAuthentication: client.requiresAuthentication(),
        status: client.getStatus(article.id),
        request: requests[0],
      })

      expect(readAuthenticationOutput()).toEqual({
        requiresAuthentication: expectedAuthentication,
        status: 'unsynced',
        request: {
          url: 'http://localhost/',
          options: { cache: 'no-store', redirect: 'manual' },
        },
      })
      client.destroy()
    },
  )

  it.each([
    { scenario: 'the app is reachable', result: 'reachable' as const },
    { scenario: 'the app is unreachable', result: 'unreachable' as const },
  ])('clears the login prompt when $scenario', async ({ result }) => {
    const results: ('redirected' | 'reachable' | 'unreachable')[] = [
      'redirected',
      result,
    ]
    const checkAccessRedirect = vi.fn(() =>
      Promise.resolve(results.shift() ?? 'unreachable'),
    )
    const { client, providers } = createFixture(new Map(), new Set(), {
      checkAccessRedirect,
    })
    await client.start()
    const article = client.createArticle()._unsafeUnwrap()
    await Promise.resolve()
    const provider = providers.find(({ docId }) => docId === article.id)

    provider?.emitConnectionClose()
    await new Promise((resolve) => setTimeout(resolve, 0))
    const initiallyRequired = client.requiresAuthentication()
    provider?.emitConnectionClose()
    await new Promise((resolve) => setTimeout(resolve, 0))

    const readAuthenticationOutput = () => ({
      initiallyRequired,
      requiresAuthentication: client.requiresAuthentication(),
      status: client.getStatus(article.id),
      checks: checkAccessRedirect.mock.calls.length,
    })

    expect(readAuthenticationOutput()).toEqual({
      initiallyRequired: true,
      requiresAuthentication: false,
      status: 'unsynced',
      checks: 2,
    })
    client.destroy()
  })

  it('clears the login prompt when the websocket reconnects', async () => {
    const checkAccessRedirect = vi.fn(() =>
      Promise.resolve('redirected' as const),
    )
    const { client, providers } = createFixture(new Map(), new Set(), {
      checkAccessRedirect,
    })
    await client.start()
    const article = client.createArticle()._unsafeUnwrap()
    await Promise.resolve()
    const provider = providers.find(({ docId }) => docId === article.id)

    provider?.emitConnectionClose()
    await new Promise((resolve) => setTimeout(resolve, 0))
    const initiallyRequired = client.requiresAuthentication()
    provider?.emitStatus('connected')

    const readAuthenticationOutput = () => ({
      initiallyRequired,
      requiresAuthentication: client.requiresAuthentication(),
      status: client.getStatus(article.id),
      checks: checkAccessRedirect.mock.calls.length,
    })

    expect(readAuthenticationOutput()).toEqual({
      initiallyRequired: true,
      requiresAuthentication: false,
      status: 'syncing',
      checks: 1,
    })
    client.destroy()
  })

  it('runs only one authentication check for simultaneous document failures', async () => {
    const checkAccessRedirect = vi.fn(() =>
      Promise.resolve('unreachable' as const),
    )
    const { client, providers, setArticleId } = createFixture(
      new Map(),
      new Set(),
      { checkAccessRedirect },
    )
    await client.start()
    const firstArticle = client.createArticle()._unsafeUnwrap()
    setArticleId('018f0000-0000-7000-8000-000000000006')
    const secondArticle = client.createArticle()._unsafeUnwrap()
    await Promise.resolve()
    const articles = [firstArticle, secondArticle]
    const articleProviders = articles.map(({ id }) =>
      providers.find(({ docId }) => docId === id),
    )

    articleProviders[0]?.emitConnectionClose()
    articleProviders[1]?.emitConnectionClose()
    await new Promise((resolve) => setTimeout(resolve, 0))

    const readAuthenticationOutput = () => ({
      requiresAuthentication: client.requiresAuthentication(),
      statuses: articles.map(({ id }) => client.getStatus(id)),
      checks: checkAccessRedirect.mock.calls.length,
    })

    expect(readAuthenticationOutput()).toEqual({
      requiresAuthentication: false,
      statuses: ['unsynced', 'unsynced'],
      checks: 1,
    })
    client.destroy()
  })

  it('opens an article added to the index after startup', async () => {
    const { client, docs, providers } = createFixture()
    await client.start()
    const entry = new Y.Map<unknown>()
    entry.set('createdAt', 1_800_000_000_000)
    docs[0]
      ?.getMap<Y.Map<unknown>>('articles')
      .set('018f0000-0000-7000-8000-000000000003', entry)
    await Promise.resolve()

    expect(providers.map(({ docId }) => docId)).toEqual([
      'article-index',
      '018f0000-0000-7000-8000-000000000003',
    ])
    client.destroy()
  })

  it('uses a secure websocket URL for an HTTPS page', async () => {
    vi.stubGlobal('window', { location: { href: 'https://example.test/' } })
    const { client, providers } = createFixture()
    await Promise.resolve()

    expect(providers.map(({ url }) => url)).toEqual([
      'wss://example.test/api/sync',
    ])
    client.destroy()
  })

  it('does not open article documents when destroyed before local loading finishes', async () => {
    const { client, providers } = createFixture()
    const start = client.start()
    client.destroy()
    const startResult = await start.match(
      () => 'started',
      (error) => error.message,
    )

    const readStartOutput = () => [
      startResult,
      providers.map(({ docId }) => docId),
    ]

    expect(readStartOutput()).toEqual([
      'The sync client has been destroyed',
      ['article-index'],
    ])
  })

  it('does not index an article when its local document cannot be created', () => {
    const id = '018f0000-0000-7000-8000-000000000004'
    const { client, setArticleId } = createFixture(
      new Map(),
      new Set(),
      undefined,
      new Set([id]),
    )
    setArticleId(id)
    const createResult = client.createArticle().match(
      () => 'created',
      (error) => error.message,
    )

    const readCreateOutput = () => [createResult, client.listArticles()]

    expect(readCreateOutput()).toEqual([
      'Failed to initialize document synchronization',
      [],
    ])
    client.destroy()
  })

  it('reports provider initialization errors after restoring stored articles', async () => {
    const docId = '018f0000-0000-7000-8000-000000000005'
    const savedIndex = new Y.Doc()
    const entry = new Y.Map<unknown>()
    entry.set('createdAt', 1_800_000_000_000)
    savedIndex.getMap<Y.Map<unknown>>('articles').set(docId, entry)
    const storage = new Map([
      ['article-index', Y.encodeStateAsUpdate(savedIndex)],
    ])
    savedIndex.destroy()

    const { client, providers } = createFixture(storage, new Set([docId]))
    const startResult = await client.start().match(
      () => 'started',
      (error) => error.message,
    )
    await Promise.resolve()

    const readStartOutput = () => [
      startResult,
      providers.map(({ docId: room }) => room),
      client.getError()?.message,
    ]

    expect(readStartOutput()).toEqual([
      'started',
      ['article-index'],
      'Failed to initialize document synchronization',
    ])
    client.destroy()
  })
})
