import { Result } from 'neverthrow'
import * as Y from 'yjs'

import { toSyncClientError } from '#lib/sync-client-errors'

export const lastSharedArticleOrigin = { type: 'last-shared-article' }

export function recordSharedArticle(
  doc: Y.Doc,
  destinationId: string,
  pullRequestUrl: string | null,
  content: string,
) {
  return Result.fromThrowable(() => {
    const records = doc.getMap<string>('lastSharedArticles')
    const recordKey = JSON.stringify([destinationId, pullRequestUrl])
    if (records.get(recordKey) === content) return

    doc.transact(() => {
      records.set(recordKey, content)
    }, lastSharedArticleOrigin)
  }, toSyncClientError)()
}
