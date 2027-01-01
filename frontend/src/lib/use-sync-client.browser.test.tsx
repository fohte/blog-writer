import { errAsync, ok, okAsync } from 'neverthrow'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'

import type { SyncClientApi } from '#lib/sync-client'
import { SyncClientError } from '#lib/sync-client-errors'
import { useSyncClient } from '#lib/use-sync-client'

const { createSyncClientMock } = vi.hoisted(() => ({
  createSyncClientMock: vi.fn(),
}))

vi.mock('#lib/sync-client', () => ({
  createSyncClient: createSyncClientMock,
}))

describe('useSyncClient', () => {
  it('keeps a duplication error through sync changes until the next article action', async () => {
    let notify = () => {}
    const client: Partial<SyncClientApi> = {
      start: () => okAsync(undefined),
      duplicateArticle: () =>
        errAsync(
          new SyncClientError('The article is not ready to copy', undefined),
        ),
      trashArticle: () => ok(undefined),
      listArticles: () => [],
      getError: () => undefined,
      requiresAuthentication: () => false,
      subscribe: (listener) => {
        notify = listener
        return () => true
      },
      destroy: () => {},
    }
    createSyncClientMock.mockReturnValue(ok(client))
    let hook: ReturnType<typeof useSyncClient> | undefined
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
      hook?.duplicateArticle('sample-article')
      return Promise.resolve()
    })
    const afterDuplicate = hook?.error
    act(() => {
      notify()
    })
    const afterSyncChange = hook?.error
    act(() => {
      hook?.trashArticle('sample-article')
    })

    const readErrors = () => ({
      afterDuplicate,
      afterSyncChange,
      afterNextAction: hook?.error,
    })
    expect(readErrors()).toEqual({
      afterDuplicate: 'The article is not ready to copy',
      afterSyncChange: 'The article is not ready to copy',
      afterNextAction: undefined,
    })
    act(() => {
      root.unmount()
    })
  })
})
