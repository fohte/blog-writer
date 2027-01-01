import * as decoding from 'lib0/decoding'
import * as encoding from 'lib0/encoding'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as syncProtocol from 'y-protocols/sync'
import { messageSync } from 'y-websocket'
import * as Y from 'yjs'

import { readBody, setBody } from '#article/index'
import type { SyncClientApi } from '#lib/sync-client'
import { createSyncClient } from '#lib/sync-client'
import { createWebsocketConnection } from '#lib/sync-client-document'
import { createMemoryStorage } from '#test-support/local-storage.test-support.test'

const ARTICLE_ID = 'sample-article'

/** A socket whose frames the test hands to the server one at a time. */
class FakeSocket {
  static opened: FakeSocket[] = []
  readonly OPEN = 1
  readyState = 0
  binaryType = ''
  onopen: (() => void) | null = null
  onmessage: ((event: { data: Uint8Array }) => void) | null = null
  onclose: ((event: { code: number }) => void) | null = null
  onerror: (() => void) | null = null
  private readonly sent: Uint8Array[] = []

  constructor(readonly url: string) {
    FakeSocket.opened.push(this)
  }

  send(frame: Uint8Array) {
    this.sent.push(frame)
  }

  close() {
    this.readyState = 3
  }

  /** As the server does, opens with its own step 1 before reading anything. */
  connect(serverDoc: Y.Doc) {
    this.readyState = this.OPEN
    this.onopen?.()
    const encoder = encoding.createEncoder()
    encoding.writeVarUint(encoder, messageSync)
    syncProtocol.writeSyncStep1(encoder, serverDoc)
    this.onmessage?.({ data: encoding.toUint8Array(encoder) })
  }

  handle(serverDoc: Y.Doc, count = Infinity) {
    for (let handled = 0; handled < count;) {
      const frame = this.sent.shift()
      if (!frame) return
      const decoder = decoding.createDecoder(frame)
      if (decoding.readVarUint(decoder) !== messageSync) continue
      handled += 1
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, messageSync)
      syncProtocol.readSyncMessage(decoder, encoder, serverDoc, null)
      if (encoding.length(encoder) > 1)
        this.onmessage?.({ data: encoding.toUint8Array(encoder) })
    }
  }

  drop() {
    this.onclose?.({ code: 1006 })
  }
}

const clients: SyncClientApi[] = []
const savedDocuments = new Map<string, Uint8Array>()
let storage = createMemoryStorage()
let nextArticleId = ARTICLE_ID

beforeEach(() => {
  nextArticleId = ARTICLE_ID
  storage = createMemoryStorage()
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('WebSocket', FakeSocket)
})

afterEach(() => {
  for (const client of clients.splice(0)) client.destroy()
  savedDocuments.clear()
  FakeSocket.opened = []
  vi.unstubAllGlobals()
})

const createClient = () => {
  const client = createSyncClient({
    createDoc: () => new Y.Doc(),
    createPersistence: (docId, doc) => {
      const saved = savedDocuments.get(docId)
      if (saved) Y.applyUpdate(doc, saved)
      doc.on('update', () => {
        savedDocuments.set(docId, Y.encodeStateAsUpdate(doc))
      })
      const persistence = {
        synced: false,
        on: (_event: 'synced', listener: () => void) => {
          queueMicrotask(() => {
            persistence.synced = true
            listener()
          })
        },
      }
      return persistence
    },
    createWebsocketProvider: createWebsocketConnection,
    createArticleId: () => nextArticleId,
    now: () => 1_800_000_000_000,
    checkAccessRedirect: () => Promise.resolve('unreachable'),
  })._unsafeUnwrap()
  clients.push(client)
  return client
}

const load = () => new Promise((resolve) => setTimeout(resolve))

const open = async (client: SyncClientApi) => {
  const doc = client.openDocument(ARTICLE_ID)._unsafeUnwrap()
  await load()
  return doc
}

const articleSocket = () => {
  const socket = FakeSocket.opened.find(({ url }) =>
    url.endsWith(`/${ARTICLE_ID}`),
  )
  if (!socket) throw new Error('the article has not connected')
  return socket
}

const recordOf = (id = ARTICLE_ID) => {
  const value = storage.getItem(`blog-writer.local-article.${id}`)
  if (value === null || value === 'received') return value
  return 'unsent'
}

const storeCopy = (body: string) => {
  const doc = new Y.Doc()
  setBody(doc, body)
  savedDocuments.set(ARTICLE_ID, Y.encodeStateAsUpdate(doc))
}

describe('local article record', () => {
  it('marks a stored copy without a record as unsent', async () => {
    storeCopy('Stored draft\n')
    await open(createClient())

    expect(recordOf()).toEqual('unsent')
  })

  it.each([
    { name: 'nothing', body: '' },
    { name: 'a body', body: 'Server draft\n' },
  ])(
    'marks an article first received from the server, holding $name, as received',
    async ({ body }) => {
      const serverDoc = new Y.Doc()
      if (body) setBody(serverDoc, body)
      const doc = await open(createClient())
      articleSocket().connect(serverDoc)
      articleSocket().handle(serverDoc)

      const readOutput = () => ({ record: recordOf(), body: readBody(doc) })
      expect(readOutput()).toEqual({ record: 'received', body })
    },
  )

  it('keeps a received stored copy received', async () => {
    storeCopy('Stored draft\n')
    storage.setItem(`blog-writer.local-article.${ARTICLE_ID}`, 'received')
    await open(createClient())

    expect(recordOf()).toEqual('received')
  })

  it('confirms again on the connection after one that closed too early', async () => {
    const serverDoc = new Y.Doc()
    const doc = await open(createClient())
    setBody(doc, 'Offline draft\n')
    const first = articleSocket()
    first.connect(serverDoc)
    first.handle(serverDoc, 2)
    first.drop()
    const second = await vi.waitFor(() => {
      const socket = FakeSocket.opened.at(-1)
      if (!socket || socket === first) throw new Error('not reconnected')
      return socket
    })
    second.connect(serverDoc)
    second.handle(serverDoc, 1)
    const beforeConfirmation = recordOf()
    second.handle(serverDoc)

    const readOutput = () => ({ beforeConfirmation, after: recordOf() })
    expect(readOutput()).toEqual({
      beforeConfirmation: 'unsent',
      after: 'received',
    })
  })

  it('does not take messages from another tab as a confirmation', async () => {
    const doc = await open(createClient())
    setBody(doc, 'Offline draft\n')
    await open(createClient())

    expect(recordOf()).toEqual('unsent')
  })

  it('duplicates an article received here before the confirmation arrived', async () => {
    const serverDoc = new Y.Doc()
    setBody(serverDoc, 'Server draft\n')
    const client = createClient()
    await open(client)
    articleSocket().connect(serverDoc)
    articleSocket().handle(serverDoc, 1)
    articleSocket().drop()
    const index = client.openDocument('article-index')._unsafeUnwrap()
    const entry = new Y.Map<unknown>()
    entry.set('title', 'Sample title')
    index.getMap('articles').set(ARTICLE_ID, entry)
    nextArticleId = 'sample-copy'
    const copy = await client.duplicateArticle(ARTICLE_ID)

    const readOutput = () => ({
      copied: copy.isOk(),
      source: recordOf(),
      copy: recordOf('sample-copy'),
    })
    expect(readOutput()).toEqual({
      copied: true,
      source: null,
      copy: 'unsent',
    })
  })

  it('records nothing for an article this device never received', async () => {
    await open(createClient())
    articleSocket().drop()

    expect(recordOf()).toEqual(null)
  })

  it.each([
    {
      name: 'the server confirms it stored the edits',
      run: (socket: FakeSocket, serverDoc: Y.Doc) => {
        socket.handle(serverDoc)
        return Promise.resolve()
      },
      record: 'received',
    },
    {
      name: 'the server state has only just arrived',
      run: (socket: FakeSocket, serverDoc: Y.Doc) => {
        socket.handle(serverDoc, 1)
        return Promise.resolve()
      },
      record: 'unsent',
    },
    {
      name: 'the connection closes before the confirmation',
      run: (socket: FakeSocket, serverDoc: Y.Doc) => {
        socket.handle(serverDoc, 2)
        socket.drop()
        return Promise.resolve()
      },
      record: 'unsent',
    },
    {
      name: 'this tab edits during the check',
      run: (socket: FakeSocket, serverDoc: Y.Doc, doc: Y.Doc) => {
        socket.handle(serverDoc, 1)
        setBody(doc, 'Edited during the check\n')
        socket.handle(serverDoc)
        return Promise.resolve()
      },
      record: 'unsent',
    },
    {
      name: 'another tab edits during the check',
      run: async (socket: FakeSocket, serverDoc: Y.Doc) => {
        socket.handle(serverDoc, 1)
        const otherTab = await open(createClient())
        setBody(otherTab, 'Edited in another tab\n')
        socket.handle(serverDoc)
      },
      record: 'unsent',
    },
  ])('leaves the record $record when $name', async ({ run, record }) => {
    const serverDoc = new Y.Doc()
    const doc = await open(createClient())
    setBody(doc, 'Offline draft\n')
    const socket = articleSocket()
    socket.connect(serverDoc)
    await run(socket, serverDoc, doc)

    expect(recordOf()).toEqual(record)
  })

  it('marks a received article unsent on a write that keeps its edit time', async () => {
    const serverDoc = new Y.Doc()
    const client = createClient()
    await open(client)
    articleSocket().connect(serverDoc)
    articleSocket().handle(serverDoc)
    const before = recordOf()
    client
      .recordSharedArticle(ARTICLE_ID, 'sample-site', null, 'Shared text')
      ._unsafeUnwrap()

    const readOutput = () => ({ before, after: recordOf() })
    expect(readOutput()).toEqual({ before: 'received', after: 'unsent' })
  })

  it('marks created and duplicated articles unsent', async () => {
    const client = createClient()
    client.createArticle()._unsafeUnwrap()
    const created = recordOf()
    await load()
    articleSocket().connect(new Y.Doc())
    articleSocket().handle(new Y.Doc())
    nextArticleId = 'sample-copy'
    ;(await client.duplicateArticle(ARTICLE_ID))._unsafeUnwrap()

    const readOutput = () => ({
      created,
      source: recordOf(),
      copy: recordOf('sample-copy'),
    })
    expect(readOutput()).toEqual({
      created: 'unsent',
      source: 'received',
      copy: 'unsent',
    })
  })

  it('keeps editing and syncing when storage fails', async () => {
    const fail = () => {
      throw new Error('storage unavailable')
    }
    vi.stubGlobal('localStorage', {
      getItem: fail,
      setItem: fail,
      removeItem: fail,
    })
    const serverDoc = new Y.Doc()
    const doc = await open(createClient())
    setBody(doc, 'Draft\n')
    articleSocket().connect(serverDoc)
    articleSocket().handle(serverDoc)

    expect(readBody(serverDoc)).toEqual('Draft\n')
  })

  it('drops a received record when the edit cannot be recorded', async () => {
    storage.setItem(`blog-writer.local-article.${ARTICLE_ID}`, 'received')
    const doc = await open(createClient())
    vi.spyOn(storage, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded')
    })
    setBody(doc, 'Draft\n')

    expect(recordOf()).toEqual(null)
  })
})
