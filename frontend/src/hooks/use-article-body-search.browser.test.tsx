import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useArticleBodySearch } from '#hooks/use-article-body-search'

type Request = {
  url: string
  signal: AbortSignal
  respond: (response: Response) => void
  fail: (error: Error) => void
}

let requests: Request[]
let root: Root
let current: ReturnType<typeof useArticleBodySearch>

function Harness({ query, ids }: { query: string | undefined; ids: string[] }) {
  current = useArticleBodySearch(query, ids)
  return null
}

function render(query: string | undefined, ids: string[] = []) {
  act(() => {
    root.render(<Harness query={query} ids={ids} />)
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
      new Promise<Response>((resolve, reject) => {
        requests.push({ url, signal, respond: resolve, fail: reject })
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

  it('searches again 1 second after an article is added, keeping the shown matches', async () => {
    render('beans', ['first'])
    await wait(300)
    await respond(0, found('first'))
    render('beans', ['first', 'copy'])
    await wait(999)
    const beforeDelay = read()
    await wait(1)
    const inFlight = read()
    await respond(1, found('first', 'copy'))

    const shown = { status: 'done', articleIds: ['first'] }
    const readResult = () => ({ beforeDelay, inFlight, after: read().search })
    expect(readResult()).toEqual({
      beforeDelay: { search: shown, requests: [request('beans', true)] },
      inFlight: {
        search: shown,
        // Replacing a request aborts its signal, finished or not.
        requests: [request('beans', true), request('beans')],
      },
      after: { status: 'done', articleIds: ['first', 'copy'] },
    })
  })

  it('waits another second for each further addition', async () => {
    render('beans', ['first'])
    await wait(300)
    await respond(0, found('first'))
    render('beans', ['first', 'second'])
    await wait(999)
    render('beans', ['first', 'second', 'third'])
    await wait(999)
    const beforeDelay = requests.length
    await wait(1)

    const readResult = () => ({ beforeDelay, after: requests.length })
    expect(readResult()).toEqual({ beforeDelay: 1, after: 2 })
  })

  it('searches again for a restored article, not for removed or reordered ones', async () => {
    render('beans', ['first', 'second'])
    await wait(300)
    await respond(0, found('first'))
    render('beans', ['second', 'first'])
    render('beans', ['second'])
    await wait(2000)
    const afterRemoval = requests.length
    render('beans', ['first', 'second'])
    await wait(1000)

    const readResult = () => ({ afterRemoval, afterRestore: requests.length })
    expect(readResult()).toEqual({ afterRemoval: 1, afterRestore: 2 })
  })

  it.each<[string, (replaced: Request) => void]>([
    [
      'answer',
      (replaced) => {
        replaced.respond(found('stale'))
      },
    ],
    [
      'failure',
      (replaced) => {
        replaced.fail(new TypeError('network'))
      },
    ],
  ])(
    'ignores the late %s of a request replaced after an addition',
    async (_name, settle) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      render('beans', ['first'])
      await wait(300)
      render('beans', ['first', 'copy'])
      await wait(1000)
      await act(async () => {
        requests.slice(0, 1).forEach(settle)
        await vi.advanceTimersByTimeAsync(0)
      })
      const late = read().search
      await respond(1, found('copy'))

      const readResult = () => ({
        late,
        after: read().search,
        warnings: warn.mock.calls.length,
      })
      expect(readResult()).toEqual({
        late: { status: 'searching' },
        after: { status: 'done', articleIds: ['copy'] },
        warnings: 0,
      })
    },
  )

  it('shows the failure of searching again after an addition', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    render('beans', ['first'])
    await wait(300)
    await respond(0, found('first'))
    render('beans', ['first', 'copy'])
    await wait(1000)
    await respond(1, new Response(null, { status: 500 }))

    expect(read().search).toEqual({ status: 'failed' })
  })
})
