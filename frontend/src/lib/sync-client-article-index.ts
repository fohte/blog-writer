import * as Y from 'yjs'

import { parseArticlePublication } from '#article/article-publication'
import { DEFAULT_ARTICLE_TITLE, TRASH_RETENTION_MS } from '#article/constants'
import type { ArticleFileSyncStatus } from '#lib/file-sync-api'
import type { Article } from '#lib/sync-client'

function isArticleFileSyncStatus(
  value: unknown,
): value is ArticleFileSyncStatus {
  return value === 'unset' || value === 'synced' || value === 'external_changed'
}

export function listIndexedArticles(index: Y.Doc, now: number): Article[] {
  return [...index.getMap<Y.Map<unknown>>('articles')]
    .filter(([, entry]) => {
      const trashedAt = entry.get('trashedAt')
      // shortcut: expired articles only stop being listed and opened, their data stays on the server, purge it if storage becomes a concern.
      return (
        typeof trashedAt !== 'number' || now - trashedAt < TRASH_RETENTION_MS
      )
    })
    .map(([id, entry]) => {
      const createdAt = entry.get('createdAt')
      const updatedAt = entry.get('updatedAt')
      const trashedAt = entry.get('trashedAt')
      const title = entry.get('title')
      const syncFilePath = entry.get('syncFilePath')
      const syncFileHash = entry.get('syncFileHash')
      const syncFileStatus = entry.get('syncFileStatus')
      const exportDestinationId = entry.get('exportDestinationId')
      const exportSlug = entry.get('exportSlug')
      const exportFrontmatter = entry.get('exportFrontmatter')
      const publication = parseArticlePublication(entry.get('publication'))
      return {
        id,
        createdAt: typeof createdAt === 'number' ? createdAt : 0,
        ...(typeof updatedAt === 'number' ? { updatedAt } : {}),
        ...(typeof trashedAt === 'number' ? { trashedAt } : {}),
        title: typeof title === 'string' ? title : DEFAULT_ARTICLE_TITLE,
        ...(typeof syncFilePath === 'string' ? { syncFilePath } : {}),
        ...(typeof syncFileHash === 'string' ? { syncFileHash } : {}),
        ...(isArticleFileSyncStatus(syncFileStatus) ? { syncFileStatus } : {}),
        ...(typeof exportDestinationId === 'string'
          ? { exportDestinationId }
          : {}),
        ...(typeof exportSlug === 'string' ? { exportSlug } : {}),
        ...(typeof exportFrontmatter === 'string' ? { exportFrontmatter } : {}),
        ...(publication === undefined ? {} : { publication }),
      }
    })
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
}
