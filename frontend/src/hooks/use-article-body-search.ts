import { useEffect, useRef, useState } from 'react'

import { searchArticles } from '#lib/article-search-api'

export type ArticleBodySearch =
  | { status: 'searching' }
  | { status: 'failed' }
  | { status: 'done'; articleIds: readonly string[] }

// Waits for a pause in typing so that each keystroke does not reach the server.
const SEARCH_DELAY_MS = 300
// The server receives the content of a new article apart from the index listing it.
const ADDED_ARTICLE_DELAY_MS = 1000

/** Counts the times an ID that was not there before shows up. */
function useAdditionCount(ids: readonly string[]) {
  const [known, setKnown] = useState(() => ({ ids: new Set(ids), count: 0 }))
  const current = new Set(ids)
  const added = ids.some((id) => !known.ids.has(id))
  // React reruns the component with the new state before committing this render.
  if (added || current.size !== known.ids.size) {
    setKnown({ ids: current, count: known.count + (added ? 1 : 0) })
  }
  return known.count
}

/**
 * Asks the server which articles match `query`. Pass `undefined` while there is
 * nothing to ask. `search` stays `searching` until the first answer for the
 * current query arrives, including while it is `undefined`. Passing a query
 * again later asks again. An ID added to `listedIds` also asks again, keeping
 * the shown answer until the next one arrives.
 */
export function useArticleBodySearch(
  query: string | undefined,
  listedIds: readonly string[],
) {
  const [response, setResponse] = useState<{
    query: string
    result: ArticleBodySearch
  }>()
  const [attempt, setAttempt] = useState(0)
  const additionCount = useAdditionCount(listedIds)
  // Whether a request was already scheduled for this query and attempt.
  const scheduled = useRef(false)

  // Apart from the request effect, so that an added article keeps the answer.
  useEffect(
    () => () => {
      scheduled.current = false
      setResponse(undefined)
    },
    [query, attempt],
  )

  useEffect(() => {
    if (query === undefined) return
    const delay = scheduled.current ? ADDED_ARTICLE_DELAY_MS : SEARCH_DELAY_MS
    scheduled.current = true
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
    }, delay)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query, attempt, additionCount])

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
