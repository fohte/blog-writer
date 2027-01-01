import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useArticleCounts } from '#hooks/use-article-counts'
import type { ArticleCounts } from '#lib/article-summaries-api'
import type { Article } from '#lib/sync-client'

const article: Article = {
  id: 'article-a',
  title: 'A sample article',
  createdAt: Date.UTC(2026, 0, 15),
}
const editedArticle: Article = { ...article, updatedAt: Date.UTC(2026, 0, 16) }

function counts(memoCount: number): ArticleCounts {
  return {
    id: article.id,
    memo_count: memoCount,
    body_is_empty: false,
    proposal_count: 5,
    slug_only_proposal_count: 2,
  }
}

function summary(memoCount: number) {
  return { memoCount, bodyIsEmpty: false, proposalCount: 5 }
}

let host: HTMLDivElement
let root: Root
let pendingReads: Array<(status: number, body: unknown) => void>
let result: ReturnType<typeof useArticleCounts>

function Probe(props: { articles: Article[]; enabled: boolean }) {
  result = useArticleCounts(props.articles, props.enabled)
  return null
}

async function render(articles = [article], enabled = true) {
  await act(async () => {
    root.render(<Probe articles={articles} enabled={enabled} />)
    await Promise.resolve()
  })
}

async function advance(milliseconds: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(milliseconds)
  })
}

async function respond(index: number, body: unknown, status = 200) {
  await act(async () => {
    pendingReads[index]?.(status, body)
    await vi.advanceTimersByTimeAsync(0)
  })
}

function readState() {
  return { summary: result.read(article.id), failed: result.failed }
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  pendingReads = []
  vi.stubGlobal('fetch', () => {
    return new Promise((resolve) => {
      pendingReads.push((status, body) => {
        // A real Response reads its body outside the faked timers.
        resolve({
          ok: status === 200,
          status,
          json: () => Promise.resolve(body),
        })
      })
    })
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => {
    root.unmount()
  })
  host.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('useArticleCounts', () => {
  it('drops the slug suggestions from the count while the slug is locked', async () => {
    await render()
    await respond(0, { articles: [counts(3)] })

    const readBoth = () => [
      result.read(article.id),
      result.read(article.id, true),
    ]
    expect(readBoth()).toEqual([
      summary(3),
      { ...summary(3), proposalCount: 3 },
    ])
  })

  it('reads 1 second and 61 seconds after the last index change only', async () => {
    await render()
    await advance(120_000)
    const readsAfter = async (milliseconds: number) => {
      await advance(milliseconds)
      return pendingReads.length
    }
    const beforeChange = pendingReads.length

    await render([editedArticle])
    const beforeFirstDelay = await readsAfter(999)
    const afterFirstDelay = await readsAfter(1)
    await render([{ ...editedArticle, title: 'A renamed article' }])
    const afterSecondChange = await readsAfter(1_000)
    // A rebuilt array with the same contents does not start over.
    await render([{ ...editedArticle, title: 'A renamed article' }])
    const beforeLateDelay = await readsAfter(59_999)
    const afterLateDelay = await readsAfter(1)
    const later = await readsAfter(600_000)

    const readCounts = () => ({
      beforeChange,
      beforeFirstDelay,
      afterFirstDelay,
      afterSecondChange,
      beforeLateDelay,
      afterLateDelay,
      later,
    })
    expect(readCounts()).toEqual({
      beforeChange: 3,
      beforeFirstDelay: 3,
      afterFirstDelay: 4,
      afterSecondChange: 5,
      beforeLateDelay: 5,
      afterLateDelay: 6,
      later: 6,
    })
  })

  it('reads nothing while disabled and reads as soon as it is enabled', async () => {
    await render([article], false)
    await advance(120_000)
    const whileDisabled = pendingReads.length

    await render()

    const readCounts = () => ({ whileDisabled, enabled: pendingReads.length })
    expect(readCounts()).toEqual({ whileDisabled: 0, enabled: 1 })
  })

  it('keeps the late read of a change through being disabled', async () => {
    await render()
    await advance(120_000)
    await render([editedArticle])
    await advance(1_000)
    await render([editedArticle], false)
    await render([editedArticle])
    const onReturn = pendingReads.length

    await advance(60_000)

    const readCounts = () => ({ onReturn, later: pendingReads.length })
    expect(readCounts()).toEqual({ onReturn: 5, later: 6 })
  })

  it.each([
    { name: 'an error status', body: { error: 'Failed' }, status: 500 },
    { name: 'a malformed body', body: { articles: [{}] }, status: 200 },
  ])(
    'keeps the previous counts after $name until a read succeeds',
    async ({ body, status }) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      await render()
      await respond(0, { articles: [counts(3)] })

      act(() => {
        result.reload()
      })
      await respond(1, body, status)
      const afterFailure = readState()
      act(() => {
        result.reload()
      })
      const whileRetrying = readState()
      await respond(2, { articles: [counts(4)] })

      const readStates = () => ({
        afterFailure,
        whileRetrying,
        afterSuccess: readState(),
      })
      expect(readStates()).toEqual({
        afterFailure: { summary: summary(3), failed: true },
        whileRetrying: { summary: summary(3), failed: true },
        afterSuccess: { summary: summary(4), failed: false },
      })
    },
  )

  it.each([
    { name: 'succeeds', body: { articles: [counts(3)] }, status: 200 },
    { name: 'fails', body: { error: 'Failed' }, status: 500 },
  ])(
    'ignores a read that $name after a newer one',
    async ({ body, status }) => {
      await render()
      act(() => {
        result.reload()
      })
      await respond(1, { articles: [counts(4)] })
      await respond(0, body, status)

      expect(readState()).toEqual({ summary: summary(4), failed: false })
    },
  )
})
