import type { Result } from 'neverthrow'
import { useEffect, useState } from 'react'

import type { Article, SyncClientApi, SyncState } from '#lib/sync-client'
import { createSyncClient } from '#lib/sync-client'
import type { SyncClientError } from '#lib/sync-client-errors'

export interface DuplicateFailure {
  id: string
  /** The title when the copy was requested. */
  title: string
}

export function useSyncClient() {
  const [client, setClient] = useState<SyncClientApi>()
  const [articles, setArticles] = useState<Article[]>([])
  const [statuses, setStatuses] = useState<Record<string, SyncState>>({})
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string>()
  // Kept apart from `error`: every sync state change overwrites that one, and it
  // also shows on the article screen, which has no action to clear this one.
  const [actionError, setActionError] = useState<string>()
  const [duplicatingIds, setDuplicatingIds] = useState<string[]>([])
  const [duplicateFailure, setDuplicateFailure] = useState<DuplicateFailure>()
  const [requiresAuthentication, setRequiresAuthentication] = useState(false)

  useEffect(() => {
    let active = true
    let syncClient: SyncClientApi | undefined
    let unsubscribe = () => {}

    createSyncClient().match(
      (createdClient) => {
        syncClient = createdClient
        if (!active) return
        setClient(createdClient)
        const refresh = () => {
          const nextArticles = createdClient.listArticles()
          setArticles(nextArticles)
          setError(createdClient.getError()?.message)
          setRequiresAuthentication(createdClient.requiresAuthentication())
          setStatuses(
            Object.fromEntries(
              nextArticles.map(({ id }) => [
                id,
                createdClient.getStatus(id) ?? 'saved',
              ]),
            ),
          )
        }
        unsubscribe = createdClient.subscribe(refresh)
        refresh()
        void createdClient.start().match(
          () => {
            if (!active) return
            refresh()
            setReady(true)
          },
          (startError) => {
            if (!active) return
            setError(startError.message)
            setReady(true)
          },
        )
      },
      (createError) => {
        setError(createError.message)
        setReady(true)
      },
    )

    return () => {
      active = false
      unsubscribe()
      syncClient?.destroy()
    }
  }, [])

  // Only the latest failed action is reported, until the next one starts.
  const clearActionFailure = () => {
    setActionError(undefined)
    setDuplicateFailure(undefined)
  }

  const reportActionError = (failure: SyncClientError) => {
    clearActionFailure()
    setActionError(failure.message)
  }

  const createArticle = () => {
    clearActionFailure()
    return client?.createArticle().match(
      (article) => article,
      (createError) => {
        reportActionError(createError)
        return undefined
      },
    )
  }

  const runArticleAction = (
    action: (syncClient: SyncClientApi) => Result<unknown, SyncClientError>,
  ) => {
    if (!client) return
    clearActionFailure()
    action(client).match(() => undefined, reportActionError)
  }

  const duplicateArticle = (id: string) => {
    // Clicking again while waiting must not end up with two copies.
    if (!client || duplicatingIds.includes(id)) return
    const title =
      client.listArticles().find((article) => article.id === id)?.title ?? ''
    clearActionFailure()
    setDuplicatingIds((ids) => [...ids, id])
    const finish = () => {
      setDuplicatingIds((ids) => ids.filter((other) => other !== id))
    }
    void client.duplicateArticle(id).match(finish, (copyError) => {
      // The notice does not say why, so keep the cause inspectable.
      console.warn('Duplicating an article failed', copyError)
      finish()
      clearActionFailure()
      setDuplicateFailure({ id, title })
    })
  }

  return {
    articles,
    statuses,
    client,
    ready,
    error,
    actionError,
    duplicatingIds,
    duplicateFailure,
    requiresAuthentication,
    canCreate: client !== undefined && ready,
    createArticle,
    duplicateArticle,
    trashArticle: (id: string) => {
      runArticleAction((syncClient) => syncClient.trashArticle(id))
    },
    restoreArticle: (id: string) => {
      runArticleAction((syncClient) => syncClient.restoreArticle(id))
    },
  }
}
