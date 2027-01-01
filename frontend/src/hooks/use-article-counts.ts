import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import {
  type ArticleCounts,
  getArticleSummaries,
} from '#lib/article-summaries-api'
import type { Article, ArticleSummary } from '#lib/sync-client'

// An article's content and the index reach the server separately.
const INDEX_CHANGE_DELAY_MS = 1_000
// An edit within a minute of the previous one leaves the index untouched, so one more read picks it up.
const LATE_EDIT_DELAY_MS = 61_000

/** Counts from the server, for the articles this device cannot count itself. */
export function useArticleCounts(articles: Article[], enabled: boolean) {
  const [counts, setCounts] = useState<ReadonlyMap<string, ArticleCounts>>(
    new Map(),
  )
  const [failed, setFailed] = useState(false)
  const latestRead = useRef(0)
  const enabledRef = useRef(enabled)
  // The array is rebuilt on every sync state change, so only its contents tell whether the index changed.
  const index = useMemo(() => JSON.stringify(articles), [articles])

  const reload = useCallback(() => {
    if (!enabledRef.current) return
    latestRead.current += 1
    const currentRead = latestRead.current
    void getArticleSummaries(fetch).match(
      (summaries) => {
        if (latestRead.current !== currentRead) return
        setCounts(new Map(summaries.map((summary) => [summary.id, summary])))
        setFailed(false)
      },
      (error) => {
        if (latestRead.current !== currentRead) return
        console.warn('Article summaries request failed', error)
        setFailed(true)
      },
    )
  }, [])

  useEffect(() => {
    enabledRef.current = enabled
    reload()
  }, [enabled, reload])

  // Not tied to `enabled`, so that the late read survives opening an article and coming back.
  useEffect(() => {
    const timers = [INDEX_CHANGE_DELAY_MS, LATE_EDIT_DELAY_MS].map((delay) =>
      window.setTimeout(reload, delay),
    )
    return () => {
      timers.forEach((timer) => {
        window.clearTimeout(timer)
      })
    }
  }, [index, reload])

  const read = (id: string, slugLocked = false): ArticleSummary | undefined => {
    const summary = counts.get(id)
    if (summary === undefined) return undefined
    return {
      memoCount: summary.memo_count,
      bodyIsEmpty: summary.body_is_empty,
      proposalCount:
        summary.proposal_count -
        (slugLocked ? summary.slug_only_proposal_count : 0),
    }
  }

  return { read, failed: enabled && failed, reload }
}
