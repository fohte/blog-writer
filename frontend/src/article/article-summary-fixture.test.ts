import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as Y from 'yjs'

import fixture from '#article/article-summary-fixture.json'
import { createSyncClient } from '#lib/sync-client'
import { markUnsent } from '#lib/sync-client-local-article'
import { createMemoryStorage } from '#test-support/local-storage.test-support.test'

type Edit =
  | { delete: { index: number; length: number } }
  | { insert: { index: number; text: string } }

type Case = {
  name: string
  title?: string
  slug?: string
  body: string
  edits?: Edit[]
  memos?: Record<string, object>
  proposals?: Record<string, object>
  titleProposals?: Record<string, object>
  slugProposals?: Record<string, object>
  expected: {
    memo_count: number
    body_is_empty: boolean
    proposal_count: number
    slug_only_proposal_count: number
  }
}

const ARTICLE_ID = 'article'

// The fixture's positions name items of client 2, so the body has to be written by that client.
function buildArticle(source: Case): Y.Doc {
  const doc = new Y.Doc()
  doc.clientID = 2
  const body = doc.getText('body')
  body.insert(0, source.body)
  for (const edit of source.edits ?? []) {
    if ('delete' in edit) body.delete(edit.delete.index, edit.delete.length)
    else body.insert(edit.insert.index, edit.insert.text)
  }
  for (const name of [
    'memos',
    'proposals',
    'titleProposals',
    'slugProposals',
  ] as const) {
    for (const [id, fields] of Object.entries(source[name] ?? {})) {
      doc.getMap(name).set(id, new Y.Map(Object.entries(fields)))
    }
  }
  return doc
}

function buildIndex(source: Case): Y.Doc {
  const index = new Y.Doc()
  const entry = new Y.Map<unknown>()
  entry.set('createdAt', 1)
  if (source.title !== undefined) entry.set('title', source.title)
  if (source.slug !== undefined) entry.set('exportSlug', source.slug)
  index.getMap('articles').set(ARTICLE_ID, entry)
  return index
}

function openOfflineClient(docs: Record<string, Y.Doc>) {
  return createSyncClient({
    createDoc: () => new Y.Doc(),
    createPersistence: (docId, doc) => {
      const saved = docs[docId]
      if (saved) Y.applyUpdate(doc, Y.encodeStateAsUpdate(saved))
      return { synced: true, on: () => {} }
    },
    createWebsocketProvider: () => ({
      synced: false,
      wsconnected: false,
      wsconnecting: false,
      onConnectionClose: () => {},
      onStatus: () => {},
      onSync: () => {},
      destroy: () => {},
    }),
    createArticleId: () => ARTICLE_ID,
    now: () => 1,
  })._unsafeUnwrap()
}

// The server counts the same fixture in backend/src/articles/tests.rs.
describe('getArticleSummary', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage())
    // Only an article on this device is counted, even one without any content.
    markUnsent(ARTICLE_ID)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each(fixture as Case[])('counts $name as the server does', (source) => {
    const client = openOfflineClient({
      'article-index': buildIndex(source),
      [ARTICLE_ID]: buildArticle(source),
    })
    client.openDocument(ARTICLE_ID)._unsafeUnwrap()
    const { expected } = source
    const summary = {
      memoCount: expected.memo_count,
      bodyIsEmpty: expected.body_is_empty,
    }

    expect(client.getArticleSummary(ARTICLE_ID)).toEqual({
      ...summary,
      proposalCount: expected.proposal_count,
    })
    expect(client.getArticleSummary(ARTICLE_ID, true)).toEqual({
      ...summary,
      proposalCount:
        expected.proposal_count - expected.slug_only_proposal_count,
    })
    client.destroy()
  })
})
