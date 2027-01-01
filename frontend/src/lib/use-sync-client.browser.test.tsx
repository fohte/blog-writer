import { errAsync, ok, okAsync } from 'neverthrow'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'

import type { Article, SyncClientApi } from '#lib/sync-client'
import { SyncClientError } from '#lib/sync-client-errors'
import { useSyncClient } from '#lib/use-sync-client'

const { createSyncClientMock } = vi.hoisted(() => ({
  createSyncClientMock: vi.fn(),
}))

vi.mock('#lib/sync-client', () => ({
  createSyncClient: createSyncClientMock,
}))

type Hook = ReturnType<typeof useSyncClient>

const article: Article = {
  id: 'sample-article',
  createdAt: Date.UTC(2032, 3, 9),
  title: 'Sample article',
}

describe('useSyncClient', () => {
  it.each<[string, (hook: Hook) => void]>([
    ['creating', (hook) => hook.createArticle()],
    [
      'duplicating',
      (hook) => {
        hook.duplicateArticle(article.id)
      },
    ],
    [
      'trashing',
      (hook) => {
        hook.trashArticle(article.id)
      },
    ],
    [
      'restoring',
      (hook) => {
        hook.restoreArticle(article.id)
      },
    ],
  ])(
    'keeps a duplication error apart from the sync error until %s an article',
    async (_name, runNextAction) => {
      let notify = () => {}
      const client: Partial<SyncClientApi> = {
        start: () => okAsync(undefined),
        createArticle: () => ok(article),
        duplicateArticle: vi
          .fn<SyncClientApi['duplicateArticle']>()
          .mockReturnValueOnce(
            errAsync(
              new SyncClientError(
                'The article is not ready to copy',
                undefined,
              ),
            ),
          )
          .mockReturnValue(okAsync(article)),
        trashArticle: () => ok(undefined),
        restoreArticle: () => ok(undefined),
        listArticles: () => [],
        getError: () => new SyncClientError('A sync error', undefined),
        requiresAuthentication: () => false,
        subscribe: (listener) => {
          notify = listener
          return () => true
        },
        destroy: () => {},
      }
      createSyncClientMock.mockReturnValue(ok(client))
      let hook: Hook | undefined
      const Harness = () => {
        hook = useSyncClient()
        return null
      }
      const root = createRoot(document.createElement('div'))
      await act(() => {
        root.render(<Harness />)
        return Promise.resolve()
      })

      const currentErrors = () => ({
        error: hook?.error,
        actionError: hook?.actionError,
      })

      await act(() => {
        hook?.duplicateArticle(article.id)
        return Promise.resolve()
      })
      const afterDuplicate = currentErrors()
      act(() => {
        notify()
      })
      const afterSyncChange = currentErrors()
      await act(() => {
        if (hook) runNextAction(hook)
        return Promise.resolve()
      })

      const readErrors = () => ({
        afterDuplicate,
        afterSyncChange,
        afterNextAction: currentErrors(),
      })
      const failed = {
        error: 'A sync error',
        actionError: 'The article is not ready to copy',
      }
      expect(readErrors()).toEqual({
        afterDuplicate: failed,
        afterSyncChange: failed,
        afterNextAction: { error: 'A sync error', actionError: undefined },
      })
      act(() => {
        root.unmount()
      })
    },
  )
})
