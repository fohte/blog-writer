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

/** Mounts the hook over a client holding only `article`. */
async function renderSyncClientHook(overrides: Partial<SyncClientApi>) {
  let notify = () => {}
  const client: Partial<SyncClientApi> = {
    start: () => okAsync(undefined),
    listArticles: () => [article],
    getStatus: () => 'synced',
    getError: () => undefined,
    requiresAuthentication: () => false,
    subscribe: (listener) => {
      notify = listener
      return () => true
    },
    destroy: () => {},
    ...overrides,
  }
  createSyncClientMock.mockReturnValue(ok(client))
  let current: Hook | undefined
  const Harness = () => {
    current = useSyncClient()
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(() => {
    root.render(<Harness />)
    return Promise.resolve()
  })

  return {
    hook: () => current,
    notify: () => {
      act(() => {
        notify()
      })
    },
    unmount: () => {
      act(() => {
        root.unmount()
      })
    },
  }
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
      const { hook, notify, unmount } = await renderSyncClientHook({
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
        getError: () => new SyncClientError('A sync error', undefined),
      })
      const currentErrors = () => ({
        error: hook()?.error,
        actionError: hook()?.actionError,
        duplicateFailure: hook()?.duplicateFailure,
      })

      await act(() => {
        hook()?.duplicateArticle(article.id)
        return Promise.resolve()
      })
      const afterDuplicate = currentErrors()
      notify()
      const afterSyncChange = currentErrors()
      await act(() => {
        const current = hook()
        if (current) runNextAction(current)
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
      unmount()
    },
  )

  it('keeps an action error apart from the sync error until the next action', async () => {
    const { hook, notify, unmount } = await renderSyncClientHook({
      trashArticle: () =>
        err(new SyncClientError('Could not trash', undefined)),
      restoreArticle: () => ok(undefined),
      getError: () => new SyncClientError('A sync error', undefined),
    })
    const currentErrors = () => ({
      error: hook()?.error,
      actionError: hook()?.actionError,
    })

    act(() => {
      hook()?.trashArticle(article.id)
    })
    const afterTrash = currentErrors()
    notify()
    const afterSyncChange = currentErrors()
    act(() => {
      hook()?.restoreArticle(article.id)
    })

    const readErrors = () => ({
      afterTrash,
      afterSyncChange,
      afterNextAction: currentErrors(),
    })
    const failed = { error: 'A sync error', actionError: 'Could not trash' }
    expect(readErrors()).toEqual({
      afterTrash: failed,
      afterSyncChange: failed,
      afterNextAction: { error: 'A sync error', actionError: undefined },
    })
    unmount()
  })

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
    const { hook, unmount } = await renderSyncClientHook({
      duplicateArticle: duplicate,
      trashArticle: () =>
        err(new SyncClientError('Could not trash', undefined)),
    })
    const read = () => ({
      duplicatingIds: hook()?.duplicatingIds,
      actionError: hook()?.actionError,
      duplicateFailure: hook()?.duplicateFailure,
    })

    act(() => {
      hook()?.duplicateArticle(article.id)
    })
    act(() => {
      hook()?.duplicateArticle(article.id)
      hook()?.trashArticle(article.id)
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
    unmount()
  })

  it('stops tracking a copy once it succeeds', async () => {
    const { hook, unmount } = await renderSyncClientHook({
      duplicateArticle: () => okAsync(article),
    })

    await act(() => {
      hook()?.duplicateArticle(article.id)
      return Promise.resolve()
    })

    const readResult = () => ({
      duplicatingIds: hook()?.duplicatingIds,
      actionError: hook()?.actionError,
      duplicateFailure: hook()?.duplicateFailure,
    })
    expect(readResult()).toEqual({
      duplicatingIds: [],
      actionError: undefined,
      duplicateFailure: undefined,
    })
    unmount()
  })
})
