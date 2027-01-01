import { err, ok, ResultAsync } from 'neverthrow'
import * as Y from 'yjs'

import { clearProposals } from '#article/proposals'
import { clearSlugProposals } from '#article/slug-proposals'
import { clearResearch } from '#article/sources'
import { clearTitleProposals } from '#article/title-proposals'
import type { SyncDocument } from '#lib/sync-client-document'
import { SyncClientError } from '#lib/sync-client-errors'
import { isOnDevice } from '#lib/sync-client-local-article'

export const notReadyToCopy = (id: string) =>
  new SyncClientError('The article is not ready to copy', new Error(id))

const settle = (document: SyncDocument) =>
  new Promise<void>((resolve) => {
    if (document.settled) {
      resolve()
      return
    }
    const unsubscribe = document.subscribe(() => {
      if (!document.settled) return
      unsubscribe()
      resolve()
    })
  })

/**
 * Returns a writer copying the source's content, without research, proposals or
 * sharing history, into a new document. Waits until the source settles, and errs
 * if this tab never synced it and it is not on this device.
 */
export const prepareArticleCopy = (id: string, source: SyncDocument) =>
  ResultAsync.fromSafePromise(settle(source)).andThen(() => {
    // What this tab received has no record until the server confirms it.
    if (source.syncedAt === undefined && !isOnDevice(id))
      return err(notReadyToCopy(id))
    return ok((copy: Y.Doc) => {
      Y.applyUpdate(copy, Y.encodeStateAsUpdate(source.doc))
      clearResearch(copy)
      clearProposals(copy)
      clearTitleProposals(copy)
      clearSlugProposals(copy)
      copy.getMap('lastSharedArticles').clear()
    })
  })
