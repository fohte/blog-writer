import { errAsync, okAsync } from 'neverthrow'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

import { removeEvidence } from '#article/evidence'
import {
  addMemo,
  getMoveConflicts,
  moveBlock,
  pruneEvidence,
  resolveMoveConflict,
  setBody,
} from '#article/index'
import { createSyncClient, type SyncClientApi } from '#lib/sync-client'
import { SyncClientError } from '#lib/sync-client-errors'
import { markUnsent } from '#lib/sync-client-local-article'
import type { BeginSaveCheck } from '#lib/sync-client-save-check'
import { createMemoryStorage } from '#test-support/local-storage.test-support.test'

const INDEX = 'article-index'
const CREATED_AT = Date.UTC(2032, 0, 10)
const NOW = Date.UTC(2032, 3, 9)

type Connection = {
  docId: string
  connect: () => void
  fail: () => void
  confirmSaved: () => void
}

// What this device stores, by database name.
let databases: Map<string, Uint8Array>
let connections: Connection[]
let reads: string[]
const clients: SyncClientApi[] = []

const connectedIds = () => connections.map(({ docId }) => docId)

// Article documents connect once their local copy has loaded.
const start = async (client: SyncClientApi) => {
  await client.start()
  await Promise.resolve()
}

const connection = (docId: string) => {
  const found = connections.find((candidate) => candidate.docId === docId)
  if (!found) throw new Error(`No connection for ${docId}`)
  return found
}

const encode = (write: (doc: Y.Doc) => void) => {
  const doc = new Y.Doc()
  write(doc)
  const update = Y.encodeStateAsUpdate(doc)
  doc.destroy()
  return update
}

const storeIndex = (...ids: string[]) => {
  databases.set(
    INDEX,
    encode((index) => {
      ids.forEach((id, order) => {
        const entry = new Y.Map<unknown>()
        entry.set('createdAt', CREATED_AT + order)
        entry.set('title', id)
        index.getMap('articles').set(id, entry)
      })
    }),
  )
}

const storeArticle = (id: string, body = 'A paragraph about compost.') => {
  databases.set(
    id,
    encode((doc) => {
      setBody(doc, body)
    }),
  )
}

const recordReceived = (id: string) => {
  localStorage.setItem(`blog-writer.local-article.${id}`, 'received')
}

const createClient = (
  options: { canListDatabases?: boolean; unreadable?: string } = {},
): SyncClientApi => {
  const client = createSyncClient({
    createDoc: () => new Y.Doc(),
    createPersistence: (docId, doc) => {
      // Loads asynchronously, as IndexedDB does.
      let loaded: () => void = () => {}
      const persistence = {
        synced: false,
        on: (_event: 'synced', listener: () => void) => {
          const previous = loaded
          loaded = () => {
            previous()
            listener()
          }
        },
      }
      queueMicrotask(() => {
        const saved = databases.get(docId)
        doc.on('update', () => {
          databases.set(docId, Y.encodeStateAsUpdate(doc))
        })
        if (saved) Y.applyUpdate(doc, saved)
        else databases.set(docId, Y.encodeStateAsUpdate(doc))
        persistence.synced = true
        loaded()
      })
      return persistence
    },
    createWebsocketProvider: (
      _url,
      docId,
      _doc,
      beginSaveCheck?: BeginSaveCheck,
    ) => {
      let onStatus: (event: { status: 'connected' }) => void = () => {}
      let onSync: (isSynced: boolean) => void = () => {}
      let onClose = () => {}
      connections.push({
        docId,
        connect: () => {
          onStatus({ status: 'connected' })
          onSync(true)
        },
        fail: () => {
          onClose()
        },
        confirmSaved: () => {
          beginSaveCheck?.()()
        },
      })
      return {
        synced: false,
        wsconnected: false,
        wsconnecting: true,
        onConnectionClose: (listener) => {
          onClose = listener
        },
        onStatus: (listener) => {
          onStatus = listener
        },
        onSync: (listener) => {
          onSync = listener
        },
        destroy: () => {},
      }
    },
    createArticleId: () => 'article-new',
    now: () => NOW,
    checkAccessRedirect: () => Promise.resolve('unreachable'),
    listStoredDocumentIds: () =>
      options.canListDatabases === false
        ? errAsync(new SyncClientError('unsupported', new Error()))
        : okAsync([...databases.keys()]),
    readStoredUpdates: (docId) => {
      reads.push(docId)
      if (docId === options.unreadable)
        return errAsync(new SyncClientError('unreadable', new Error()))
      const saved = databases.get(docId)
      return okAsync(saved ? [saved] : [])
    },
  })._unsafeUnwrap()
  clients.push(client)
  return client
}

beforeEach(() => {
  vi.stubGlobal('localStorage', createMemoryStorage())
  databases = new Map()
  connections = []
  reads = []
})

afterEach(() => {
  for (const client of clients.splice(0)) client.destroy()
  vi.unstubAllGlobals()
})

describe('articles connected at startup', () => {
  beforeEach(() => {
    storeIndex('received', 'unsent', 'unrecorded', 'elsewhere')
    storeArticle('received')
    storeArticle('unsent')
    storeArticle('unrecorded')
    recordReceived('received')
    markUnsent('unsent')
  })

  it.each([
    [
      'connects only those that may hold unsent content',
      true,
      [INDEX, 'unsent', 'unrecorded'],
    ],
    [
      'connects every article without a record if the databases cannot be listed',
      false,
      [INDEX, 'unsent', 'unrecorded', 'elsewhere'],
    ],
  ])('%s', async (_name, canListDatabases, expected) => {
    await start(createClient({ canListDatabases }))

    expect(connectedIds()).toEqual(expected)
  })

  it('syncs a copy without a record only once', async () => {
    await start(createClient())
    connection('unrecorded').connect()
    connection('unrecorded').confirmSaved()
    connection('unsent').confirmSaved()
    connections = []

    await start(createClient())

    expect(connectedIds()).toEqual([INDEX])
  })

  it('sends an edit that another tab left behind once the index reconnects', async () => {
    await start(createClient())
    markUnsent('received')
    connection(INDEX).connect()
    await Promise.resolve()

    expect(connectedIds()).toEqual([INDEX, 'unsent', 'unrecorded', 'received'])
  })
})

describe('reading the copies on this device', () => {
  beforeEach(() => {
    storeIndex('received', 'elsewhere')
    databases.set(
      'received',
      encode((doc) => {
        setBody(doc, 'A paragraph about beans.')
        addMemo(doc, { id: 'memo', text: 'A note', order: 0 })._unsafeUnwrap()
      }),
    )
    recordReceived('received')
  })

  const readAll = (client: SyncClientApi) =>
    ['received', 'elsewhere'].map((id) => ({
      body: client.readArticleBody(id),
      offline: client.getArticleSummary(id, false, true),
      online: client.getArticleSummary(id),
    }))

  it('counts and searches them without connecting, reading each once', async () => {
    const client = createClient()
    await start(client)

    readAll(client)
    await vi.waitFor(() => {
      expect(client.readArticleBody('received')).not.toBe('')
    })
    const output = readAll(client)
    connection(INDEX).connect()

    const readResult = () => ({ output, reads, connected: connectedIds() })

    expect(readResult()).toEqual({
      output: [
        {
          body: 'A paragraph about beans.',
          offline: { memoCount: 1, bodyIsEmpty: false, proposalCount: 0 },
          online: undefined,
        },
        { body: '', offline: undefined, online: undefined },
      ],
      reads: ['received'],
      connected: [INDEX],
    })
  })

  it.each<[string, (client: SyncClientApi) => void]>([
    [
      'on this device',
      () => {
        markUnsent('received')
      },
    ],
    [
      'elsewhere',
      (client) => {
        client
          .openDocument(INDEX)
          ._unsafeUnwrap()
          .getMap<Y.Map<unknown>>('articles')
          .get('received')
          ?.set('updatedAt', NOW)
      },
    ],
  ])('reads a copy again once it is edited %s', async (_name, edit) => {
    const client = createClient()
    await start(client)
    await vi.waitFor(() => {
      expect(client.readArticleBody('received')).not.toBe('')
    })

    storeArticle('received', 'A paragraph about peas.')
    edit(client)

    await vi.waitFor(() => {
      expect(client.readArticleBody('received')).toBe('A paragraph about peas.')
    })
  })

  it('tells the list about the other copies when one cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    recordReceived('elsewhere')
    const client = createClient({ unreadable: 'elsewhere' })
    await start(client)
    const listener = vi.fn()
    client.subscribe(listener)

    readAll(client)
    await vi.waitFor(() => {
      expect(listener).toHaveBeenCalled()
    })

    const readBodies = () => readAll(client).map(({ body }) => body)
    expect(readBodies()).toEqual(['A paragraph about beans.', ''])
  })

  it('reads an article open in this tab as it is now', async () => {
    const client = createClient()
    await start(client)
    const doc = client.openDocument('received')._unsafeUnwrap()
    await Promise.resolve()
    setBody(doc, 'A paragraph about peas.')

    const readResult = () => ({
      body: client.readArticleBody('received'),
      reads,
    })

    expect(readResult()).toEqual({
      body: 'A paragraph about peas.',
      reads: [],
    })
  })

  it('has no counts for an article that could not be fetched', async () => {
    const client = createClient()
    await start(client)
    client.openDocument('elsewhere')._unsafeUnwrap()
    await Promise.resolve()
    connection('elsewhere').fail()

    const readSummaries = () => [
      client.getArticleSummary('elsewhere'),
      client.getArticleSummary('elsewhere', false, true),
    ]

    expect(readSummaries()).toEqual([undefined, undefined])
  })
})

describe('the edit time of an article with a block move record', () => {
  const body = '## Cedar\na1\n## Fjord\nmaple\n## Vista\nz9\n'

  // Reading the record makes the client write acknowledgements.
  const storeMovedArticle = (movedAt: number) => {
    vi.spyOn(Date, 'now').mockReturnValue(movedAt)
    databases.set(
      'moved',
      encode((doc) => {
        setBody(doc, body)
        moveBlock(doc, {
          from: body.indexOf('## Fjord\n'),
          destination: body.length,
        })._unsafeUnwrap()
      }),
    )
    vi.restoreAllMocks()
  }

  beforeEach(() => {
    storeIndex('moved')
    markUnsent('moved')
  })

  it.each([
    ['is left alone when a recent record is acknowledged', Date.now(), 1],
    ['is left alone when an expired record is removed', 0, 0],
  ])('%s', async (_name, movedAt, acks) => {
    storeMovedArticle(movedAt)
    const client = createClient()
    await start(client)

    const doc = client.openDocument('moved')._unsafeUnwrap()
    const readResult = () => ({
      acks: doc.getMap('move-acks').size,
      updatedAt: client.listArticles()[0]?.updatedAt,
    })

    expect(readResult()).toEqual({ acks, updatedAt: undefined })
  })

  it('is left alone when a received move is repaired', async () => {
    const baseline = new Y.Doc()
    setBody(baseline, body)
    const mover = new Y.Doc()
    Y.applyUpdate(mover, Y.encodeStateAsUpdate(baseline))
    const other = new Y.Doc()
    Y.applyUpdate(other, Y.encodeStateAsUpdate(baseline))
    moveBlock(mover, {
      from: body.indexOf('## Fjord\n'),
      destination: body.length,
    })._unsafeUnwrap()
    other.getText('body').delete(body.indexOf('maple'), 3)
    databases.set('moved', Y.encodeStateAsUpdate(other))
    const client = createClient()
    await start(client)
    const doc = client.openDocument('moved')._unsafeUnwrap()
    await Promise.resolve()
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(mover), 'remote')

    const readResult = () => ({
      body: doc.getText('body').toJSON(),
      updatedAt: client.listArticles()[0]?.updatedAt,
    })

    expect(readResult()).toEqual({
      body: '## Cedar\na1\n## Vista\nz9\n\n## Fjord\nle\n',
      updatedAt: undefined,
    })
    for (const source of [baseline, mover, other]) source.destroy()
  })

  it('moves when the writer settles a move conflict', async () => {
    const baseline = new Y.Doc()
    setBody(baseline, body)
    const mover = new Y.Doc()
    Y.applyUpdate(mover, Y.encodeStateAsUpdate(baseline))
    const other = new Y.Doc()
    Y.applyUpdate(other, Y.encodeStateAsUpdate(baseline))
    moveBlock(mover, {
      from: body.indexOf('## Fjord\n'),
      destination: body.length,
    })._unsafeUnwrap()
    other.getText('body').insert(body.indexOf('maple') + 5, ' syrup')
    databases.set('moved', Y.encodeStateAsUpdate(other))
    const client = createClient()
    await start(client)
    const doc = client.openDocument('moved')._unsafeUnwrap()
    await Promise.resolve()
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(mover), 'remote')
    const afterReceiving = client.listArticles()[0]?.updatedAt

    const [conflict] = getMoveConflicts(doc)
    resolveMoveConflict(doc, conflict?.id ?? '', 'move')._unsafeUnwrap()

    const readUpdatedAt = () => [
      afterReceiving,
      client.listArticles()[0]?.updatedAt,
    ]

    expect(readUpdatedAt()).toEqual([undefined, NOW])
    for (const source of [baseline, mover, other]) source.destroy()
  })
})

describe('the edit time of an article with evidence', () => {
  beforeEach(() => {
    storeIndex('evidenced')
    markUnsent('evidenced')
    databases.set(
      'evidenced',
      encode((doc) => {
        setBody(doc, 'A paragraph about compost.')
        const body = doc.getText('body')
        const position = (index: number): unknown =>
          Y.relativePositionToJSON(
            Y.createRelativePositionFromTypeIndex(body, index),
          )
        // Its source is gone, so pruning drops it.
        doc.getMap('evidence').set(
          'evidence',
          new Y.Map<unknown>([
            ['from', position(0)],
            ['to', position(11)],
            ['sourceId', 'removed-source'],
            ['verdict', 'supported'],
          ]),
        )
      }),
    )
  })

  it.each<[string, (doc: Y.Doc) => void, number | undefined]>([
    ['is left alone when stale evidence is pruned', pruneEvidence, undefined],
    [
      'moves when the writer removes evidence',
      (doc) => {
        removeEvidence(doc, 'evidence')
      },
      NOW,
    ],
  ])('%s', async (_name, remove, updatedAt) => {
    const client = createClient()
    await start(client)
    const doc = client.openDocument('evidenced')._unsafeUnwrap()
    await Promise.resolve()

    remove(doc)

    const readResult = () => ({
      evidence: doc.getMap('evidence').size,
      updatedAt: client.listArticles()[0]?.updatedAt,
    })

    expect(readResult()).toEqual({ evidence: 0, updatedAt })
  })
})
