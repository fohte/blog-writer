import { err, ok, ResultAsync } from 'neverthrow'
import * as Y from 'yjs'

import { clearProposals } from '#article/proposals'
import { clearSlugProposals } from '#article/slug-proposals'
import { clearResearch } from '#article/sources'
import { clearTitleProposals } from '#article/title-proposals'
import type { SyncDocument } from '#lib/sync-client-document'
import { SyncClientError } from '#lib/sync-client-errors'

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
 * if it is not synced and this device holds nothing of it.
 */
export const prepareArticleCopy = (id: string, source: SyncDocument) =>
  ResultAsync.fromSafePromise(settle(source)).andThen(() => {
    // An empty state vector means this device never received anything to copy.
    if (
      source.status !== 'synced' &&
      Y.decodeStateVector(Y.encodeStateVector(source.doc)).size === 0
    )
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
