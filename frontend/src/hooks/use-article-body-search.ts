import { useEffect, useState } from 'react'

import { searchArticles } from '#lib/article-search-api'

export type ArticleBodySearch =
  | { status: 'searching' }
  | { status: 'failed' }
  | { status: 'done'; articleIds: readonly string[] }

// Waits for a pause in typing so that each keystroke does not reach the server.
const SEARCH_DELAY_MS = 300

/**
 * Asks the server which articles match `query`. Pass `undefined` while there is
 * nothing to ask. `search` stays `searching` until the answer for the current
 * query arrives, including while it is `undefined`. Passing a query again later
 * asks again.
 */
export function useArticleBodySearch(query: string | undefined) {
  const [response, setResponse] = useState<{
    query: string
    result: ArticleBodySearch
  }>()
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (query === undefined) return
    const controller = new AbortController()
    const settle = (result: ArticleBodySearch) => {
      if (!controller.signal.aborted) setResponse({ query, result })
    }
    const timer = setTimeout(() => {
      void searchArticles(fetch, query, controller.signal).match(
        (articleIds) => {
          settle({ status: 'done', articleIds })
        },
        (error) => {
          if (!controller.signal.aborted) {
            console.warn('Article search failed', error)
          }
          settle({ status: 'failed' })
        },
      )
    }, SEARCH_DELAY_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
      setResponse(undefined)
    }
  }, [query, attempt])

  const search: ArticleBodySearch =
    response !== undefined && response.query === query
      ? response.result
      : { status: 'searching' }

  return {
    search,
    retry: () => {
      setAttempt((current) => current + 1)
    },
  }
}
