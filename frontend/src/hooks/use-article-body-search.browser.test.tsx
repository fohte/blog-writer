import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useArticleBodySearch } from '#hooks/use-article-body-search'

type Request = {
  url: string
  signal: AbortSignal
  respond: (response: Response) => void
}

let requests: Request[]
let root: Root
let current: ReturnType<typeof useArticleBodySearch>

function Harness({ query }: { query: string | undefined }) {
  current = useArticleBodySearch(query)
  return null
}

function render(query: string | undefined) {
  act(() => {
    root.render(<Harness query={query} />)
  })
}

const wait = (milliseconds: number) =>
  act(() => vi.advanceTimersByTimeAsync(milliseconds))

async function respond(index: number, response: Response) {
  await act(async () => {
    requests[index]?.respond(response)
    await vi.advanceTimersByTimeAsync(0)
  })
}

const found = (...ids: string[]) => Response.json({ article_ids: ids })

function read() {
  return {
    search: current.search,
    requests: requests.map(({ url, signal }) => ({
      url,
      aborted: signal.aborted,
    })),
  }
}

const request = (query: string, aborted = false) => ({
  url: `/api/articles/search?query=${query}`,
  aborted,
})

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  requests = []
  vi.stubGlobal(
    'fetch',
    (url: string, { signal }: { signal: AbortSignal }) =>
      new Promise<Response>((resolve) => {
        requests.push({ url, signal, respond: resolve })
      }),
  )
  root = createRoot(document.createElement('div'))
})

afterEach(() => {
  act(() => {
    root.unmount()
  })
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('useArticleBodySearch', () => {
  it('asks the server once typing has paused for 300 ms', async () => {
    render('be')
    await wait(299)
    render('beans')
    await wait(299)
    const beforePause = read()
    await wait(1)
    await respond(0, found('first'))

    const readResult = () => ({ beforePause, after: read() })
    expect(readResult()).toEqual({
      beforePause: { search: { status: 'searching' }, requests: [] },
      after: {
        search: { status: 'done', articleIds: ['first'] },
        requests: [request('beans')],
      },
    })
  })

  it('drops the previous matches when the query changes', async () => {
    render('beans')
    await wait(300)
    await respond(0, found('first'))
    render('compost')

    expect(read().search).toEqual({ status: 'searching' })
  })

  it('ignores a late answer to the previous query', async () => {
    render('beans')
    await wait(300)
    render('compost')
    await respond(0, found('first'))
    const late = read()

    expect(late).toEqual({
      search: { status: 'searching' },
      requests: [request('beans', true)],
    })
  })

  it.each<[string, Response]>([
    ['an error status', new Response(null, { status: 500 })],
    ['an unexpected body', Response.json({ articles: [] })],
  ])('fails on %s and searches again on retry', async (_name, response) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    render('beans')
    await wait(300)
    await respond(0, response)
    const failed = read().search
    act(() => {
      current.retry()
    })
    const retrying = read().search
    await wait(300)
    await respond(1, found('first'))

    const readResult = () => ({ failed, retrying, after: read().search })
    expect(readResult()).toEqual({
      failed: { status: 'failed' },
      retrying: { status: 'searching' },
      after: { status: 'done', articleIds: ['first'] },
    })
  })

  it('asks again when the same query comes back', async () => {
    render('beans')
    await wait(300)
    await respond(0, found('first'))
    render(undefined)
    render('beans')
    const returned = read().search
    await wait(300)

    const readResult = () => ({ returned, requests: read().requests })
    expect(readResult()).toEqual({
      returned: { status: 'searching' },
      // Cleanup aborts the signal of the finished request too.
      requests: [request('beans', true), request('beans')],
    })
  })
})
