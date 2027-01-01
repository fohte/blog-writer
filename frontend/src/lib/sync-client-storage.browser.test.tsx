import { afterEach, describe, expect, it } from 'vitest'
import { IndexeddbPersistence } from 'y-indexeddb'
import * as Y from 'yjs'

import {
  listStoredDocumentIds,
  readStoredUpdates,
} from '#lib/sync-client-storage'

const ID = 'sample-stored-article'

const countUpdates = async () =>
  (await readStoredUpdates(ID))._unsafeUnwrap().length

const exists = async () =>
  (await listStoredDocumentIds())._unsafeUnwrap().includes(ID)

const removeDatabase = () =>
  new Promise((resolve) => {
    indexedDB.deleteDatabase(ID).onsuccess = resolve
  })

afterEach(removeDatabase)

describe('reading a stored article', () => {
  it('returns what y-indexeddb stored without writing to it', async () => {
    const doc = new Y.Doc()
    const persistence = new IndexeddbPersistence(ID, doc)
    await persistence.whenSynced
    doc.getText('body').insert(0, 'A paragraph about compost.')
    await persistence.destroy()

    const countBefore = await countUpdates()
    const copy = new Y.Doc()
    for (const update of (await readStoredUpdates(ID))._unsafeUnwrap())
      Y.applyUpdate(copy, update)

    const readStored = async () => ({
      body: copy.getText('body').toJSON(),
      written: (await countUpdates()) - countBefore,
      listed: await exists(),
    })

    expect(await readStored()).toEqual({
      body: 'A paragraph about compost.',
      written: 0,
      listed: true,
    })
    doc.destroy()
    copy.destroy()
  })

  it('does not create a database for an article that has none', async () => {
    const result = await readStoredUpdates(ID)

    const readOutcome = async () => ({
      failed: result.isErr(),
      listed: await exists(),
    })

    expect(await readOutcome()).toEqual({
      failed: true,
      listed: false,
    })
  })
})
