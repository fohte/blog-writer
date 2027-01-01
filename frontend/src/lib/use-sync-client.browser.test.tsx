import { err, errAsync, ok, okAsync, ResultAsync } from 'neverthrow'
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
        listArticles: () => [article],
        getStatus: () => 'synced',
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
        duplicateFailure: hook?.duplicateFailure,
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
        actionError: undefined,
        duplicateFailure: { id: article.id, title: article.title },
      }
      expect(readErrors()).toEqual({
        afterDuplicate: failed,
        afterSyncChange: failed,
        afterNextAction: {
          error: 'A sync error',
          actionError: undefined,
          duplicateFailure: undefined,
        },
      })
      act(() => {
        root.unmount()
      })
    },
  )

  it('tracks a pending copy once and reports only the latest failure', async () => {
    let failCopy = () => {}
    const duplicate = vi.fn<SyncClientApi['duplicateArticle']>(
      () =>
        new ResultAsync(
          new Promise((resolve) => {
            failCopy = () => {
              resolve(err(new SyncClientError('Not ready', undefined)))
            }
          }),
        ),
    )
    const client: Partial<SyncClientApi> = {
      start: () => okAsync(undefined),
      duplicateArticle: duplicate,
      trashArticle: () =>
        err(new SyncClientError('Could not trash', undefined)),
      listArticles: () => [article],
      getStatus: () => 'synced',
      getError: () => undefined,
      requiresAuthentication: () => false,
      subscribe: () => () => true,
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
    const read = () => ({
      duplicatingIds: hook?.duplicatingIds,
      actionError: hook?.actionError,
      duplicateFailure: hook?.duplicateFailure,
    })

    act(() => {
      hook?.duplicateArticle(article.id)
    })
    act(() => {
      hook?.duplicateArticle(article.id)
      hook?.trashArticle(article.id)
    })
    const pending = { calls: duplicate.mock.calls.length, ...read() }
    await act(() => {
      failCopy()
      return Promise.resolve()
    })

    const readResult = () => ({ pending, failed: read() })
    expect(readResult()).toEqual({
      pending: {
        calls: 1,
        duplicatingIds: [article.id],
        actionError: 'Could not trash',
        duplicateFailure: undefined,
      },
      failed: {
        duplicatingIds: [],
        actionError: undefined,
        duplicateFailure: { id: article.id, title: article.title },
      },
    })
    act(() => {
      root.unmount()
    })
  })

  it('stops tracking a copy once it succeeds', async () => {
    const client: Partial<SyncClientApi> = {
      start: () => okAsync(undefined),
      duplicateArticle: () => okAsync(article),
      listArticles: () => [article],
      getStatus: () => 'synced',
      getError: () => undefined,
      requiresAuthentication: () => false,
      subscribe: () => () => true,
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

    await act(() => {
      hook?.duplicateArticle(article.id)
      return Promise.resolve()
    })

    const readResult = () => ({
      duplicatingIds: hook?.duplicatingIds,
      actionError: hook?.actionError,
      duplicateFailure: hook?.duplicateFailure,
    })
    expect(readResult()).toEqual({
      duplicatingIds: [],
      actionError: undefined,
      duplicateFailure: undefined,
    })
    act(() => {
      root.unmount()
    })
  })
})
