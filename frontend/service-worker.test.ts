import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

import { describe, expect, it, vi } from 'vitest'

type WorkerRequest = {
  url: string
  method: string
  mode: string
}

type WorkerEvent = {
  request?: WorkerRequest
  preloadResponse?: Promise<WorkerResponse | undefined>
  waitUntil?: (promise: Promise<unknown>) => void
  respondWith?: (response: Promise<unknown>) => void
}

type WorkerResponse = {
  ok: boolean
  redirected: boolean
  clone: () => unknown
}

const template = readFileSync(
  new URL('./service-worker.js', import.meta.url),
  'utf8',
)

const createResponse = (
  options: { ok?: boolean; redirected?: boolean; cloneValue?: unknown } = {},
): WorkerResponse => ({
  ok: options.ok ?? true,
  redirected: options.redirected ?? false,
  clone: vi.fn(() => options.cloneValue ?? 'cached response'),
})

const createWorker = (
  precacheUrls: string[],
  fetchImpl: (input: unknown) => Promise<unknown>,
  events: string[] = [],
  navigationPreload: { enable: ReturnType<typeof vi.fn> } | null = {
    enable: vi.fn(() => {
      events.push('enableNavigationPreload')
      return Promise.resolve()
    }),
  },
  cacheName = 'app-shell-test',
  cacheStorageEntries = new Map<string, Map<string, unknown>>(),
) => {
  const listeners = new Map<string, (event: WorkerEvent) => void>()
  const cacheEntries =
    cacheStorageEntries.get(cacheName) ?? new Map<string, unknown>()
  cacheStorageEntries.set(cacheName, cacheEntries)
  const fetchInputs: unknown[] = []
  const workerFetch = (input: unknown) => {
    fetchInputs.push(input)
    return fetchImpl(input)
  }
  const cache = {
    put: vi.fn((request: string, response: unknown) => {
      events.push(`put:${request}`)
      cacheEntries.set(request, response)
      return Promise.resolve()
    }),
  }
  const cacheStorage = {
    open: vi.fn(() => {
      events.push('open')
      return Promise.resolve(cache)
    }),
    keys: vi.fn(() => {
      events.push('keys')
      return Promise.resolve([...cacheStorageEntries.keys()])
    }),
    match: vi.fn((request: string | WorkerRequest) => {
      const requestPath =
        typeof request === 'string' ? request : new URL(request.url).pathname
      events.push(`match:${requestPath}`)
      return Promise.resolve(
        [...cacheStorageEntries.values()]
          .map((entries) => entries.get(requestPath))
          .find((response) => response !== undefined),
      )
    }),
  }
  const workerSelf = {
    location: { origin: 'https://site.example.test' },
    addEventListener: (type: string, listener: (event: WorkerEvent) => void) =>
      listeners.set(type, listener),
    clients: {
      claim: vi.fn(() => {
        events.push('claim')
        return Promise.resolve()
      }),
    },
    skipWaiting: vi.fn(() => {
      events.push('skipWaiting')
      return Promise.resolve()
    }),
    registration: { navigationPreload },
  }
  const source = template
    .replace("'__CACHE_NAME__'", JSON.stringify(cacheName))
    .replace("'__PRECACHE_URLS__'", JSON.stringify(precacheUrls))

  runInNewContext(source, {
    caches: cacheStorage,
    fetch: workerFetch,
    self: workerSelf,
    URL,
  })

  return {
    cache,
    cacheEntries,
    cacheStorage,
    events,
    fetchInputs,
    listeners,
    workerSelf,
  }
}

const dispatchInstall = async (worker: ReturnType<typeof createWorker>) => {
  let installationPromise: Promise<unknown> | undefined
  worker.listeners.get('install')?.({
    waitUntil: (promise) => {
      installationPromise = promise
    },
  })

  const installation = await installationPromise?.then(
    () => 'installed' as const,
    () => 'rejected' as const,
  )

  return {
    installation: installation ?? 'not-started',
    cachedUrls: [...worker.cacheEntries.keys()],
    events: [...worker.events],
    skipWaitingCalls: worker.workerSelf.skipWaiting.mock.calls.length,
  }
}

const dispatchActivate = async (worker: ReturnType<typeof createWorker>) => {
  let activationPromise: Promise<unknown> | undefined
  worker.listeners.get('activate')?.({
    waitUntil: (promise) => {
      activationPromise = promise
    },
  })

  await activationPromise

  return {
    events: [...worker.events],
    navigationPreloadEnableCalls: worker.events.filter(
      (event) => event === 'enableNavigationPreload',
    ).length,
    clientClaimCalls: worker.workerSelf.clients.claim.mock.calls.length,
  }
}

const dispatchFetch = async (
  worker: ReturnType<typeof createWorker>,
  request: WorkerRequest,
  preloadResponse?: Promise<WorkerResponse | undefined>,
) => {
  let responsePromise: Promise<unknown> | undefined
  worker.listeners.get('fetch')?.({
    request,
    ...(preloadResponse === undefined ? {} : { preloadResponse }),
    respondWith: (response) => {
      responsePromise = response
    },
  })

  const response = await responsePromise

  return {
    handled: responsePromise !== undefined,
    response,
    fetchInputs: [...worker.fetchInputs],
    cacheEntries: [...worker.cacheEntries.entries()],
    events: [...worker.events],
  }
}

const navigateRequest = (path: string): WorkerRequest => ({
  url: new URL(path, 'https://site.example.test').href,
  method: 'GET',
  mode: 'navigate',
})

describe('service worker', () => {
  it.each([
    {
      scenario: 'redirects',
      response: createResponse({ redirected: true }),
    },
    {
      scenario: 'returns a non-ok response',
      response: createResponse({ ok: false }),
    },
  ])(
    'rejects installation when a precache request $scenario',
    async ({ response }) => {
      const events: string[] = []
      const fetchMock = vi.fn((input: unknown) => {
        events.push(`fetch:${String(input)}`)
        return Promise.resolve(response)
      })
      const worker = createWorker(['/index.html'], fetchMock, events)
      expect(await dispatchInstall(worker)).toEqual({
        installation: 'rejected',
        cachedUrls: [],
        events: ['open', 'fetch:/index.html'],
        skipWaitingCalls: 0,
      })
    },
  )

  it('precaches successful app shell responses before activation', async () => {
    const events: string[] = []
    const fetchMock = vi.fn((input: unknown) => {
      events.push(`fetch:${String(input)}`)
      return Promise.resolve(createResponse())
    })
    const worker = createWorker(
      ['/index.html', '/assets/app.js'],
      fetchMock,
      events,
    )
    expect(await dispatchInstall(worker)).toEqual({
      installation: 'installed',
      cachedUrls: ['/index.html', '/assets/app.js'],
      events: [
        'open',
        'fetch:/index.html',
        'fetch:/assets/app.js',
        'put:/index.html',
        'put:/assets/app.js',
      ],
      skipWaitingCalls: 0,
    })
  })

  it('keeps cached files for an open page while the new worker waits', async () => {
    const oldPageResponse = 'old page JavaScript'
    const oldCacheEntries = new Map([['/assets/old-chunk.js', oldPageResponse]])
    const cacheStorageEntries = new Map([
      ['blog-writer-app-shell-old', oldCacheEntries],
    ])
    const oldEvents: string[] = []
    const oldWorker = createWorker(
      [],
      () => Promise.resolve(createResponse({ ok: false })),
      oldEvents,
      undefined,
      'blog-writer-app-shell-old',
      cacheStorageEntries,
    )

    const newEvents: string[] = []
    const newWorker = createWorker(
      ['/assets/new-chunk.js'],
      (input) => {
        newEvents.push(`fetch:${String(input)}`)
        return Promise.resolve(createResponse())
      },
      newEvents,
      undefined,
      'blog-writer-app-shell-new',
      cacheStorageEntries,
    )
    await dispatchInstall(newWorker)
    const request: WorkerRequest = {
      url: 'https://site.example.test/assets/old-chunk.js',
      method: 'GET',
      mode: 'cors',
    }
    const result = await dispatchFetch(oldWorker, request)

    expect(result).toEqual({
      handled: true,
      response: oldPageResponse,
      fetchInputs: [request],
      cacheEntries: [['/assets/old-chunk.js', oldPageResponse]],
      events: ['match:/assets/old-chunk.js'],
    })
  })

  it('enables navigation preload before claiming clients', async () => {
    const worker = createWorker([], () => Promise.resolve(createResponse()))

    expect(await dispatchActivate(worker)).toEqual({
      events: ['keys', 'enableNavigationPreload', 'claim'],
      navigationPreloadEnableCalls: 1,
      clientClaimCalls: 1,
    })
  })

  it('claims clients when navigation preload is unavailable', async () => {
    const worker = createWorker(
      [],
      () => Promise.resolve(createResponse()),
      [],
      null,
    )

    expect(await dispatchActivate(worker)).toEqual({
      events: ['keys', 'claim'],
      navigationPreloadEnableCalls: 0,
      clientClaimCalls: 1,
    })
  })

  it('claims clients when enabling navigation preload fails', async () => {
    const events: string[] = []
    const navigationPreload = {
      enable: vi.fn(() => {
        events.push('enableNavigationPreload')
        return Promise.reject(new TypeError('preload unavailable'))
      }),
    }
    const worker = createWorker(
      [],
      () => Promise.resolve(createResponse()),
      events,
      navigationPreload,
    )

    expect(await dispatchActivate(worker)).toEqual({
      events: ['keys', 'enableNavigationPreload', 'claim'],
      navigationPreloadEnableCalls: 1,
      clientClaimCalls: 1,
    })
  })

  it('returns and caches the preloaded navigation response', async () => {
    const events: string[] = []
    const preloadResponse = createResponse({
      cloneValue: 'preloaded page copy',
    })
    const fetchMock = vi.fn(() => {
      events.push('fetch')
      return Promise.resolve(createResponse())
    })
    const worker = createWorker([], fetchMock, events)
    const request = navigateRequest('/articles/sample')
    const result = await dispatchFetch(
      worker,
      request,
      Promise.resolve(preloadResponse),
    )

    expect(result).toEqual({
      handled: true,
      response: preloadResponse,
      fetchInputs: [],
      cacheEntries: [['/index.html', 'preloaded page copy']],
      events: ['open', 'put:/index.html'],
    })
  })

  it('returns the network navigation and caches it before using the app shell', async () => {
    const events: string[] = []
    const networkResponse = createResponse({ cloneValue: 'network page copy' })
    const fetchMock = vi.fn(() => {
      events.push('fetch')
      return Promise.resolve(networkResponse)
    })
    const worker = createWorker([], fetchMock, events)
    const request = navigateRequest('/articles/sample')
    const result = await dispatchFetch(worker, request)

    expect(result).toEqual({
      handled: true,
      response: networkResponse,
      fetchInputs: [request],
      cacheEntries: [['/index.html', 'network page copy']],
      events: ['fetch', 'open', 'put:/index.html'],
    })
  })

  it('returns a redirected network page without caching it', async () => {
    const events: string[] = []
    const redirectedResponse = createResponse({ redirected: true })
    const fetchMock = vi.fn(() => {
      events.push('fetch')
      return Promise.resolve(redirectedResponse)
    })
    const worker = createWorker([], fetchMock, events)
    const request = navigateRequest('/')
    const result = await dispatchFetch(worker, request)

    expect(result).toEqual({
      handled: true,
      response: redirectedResponse,
      fetchInputs: [request],
      cacheEntries: [],
      events: ['fetch'],
    })
  })

  it('fetches the navigation request when preload has no response', async () => {
    const networkResponse = createResponse({ cloneValue: 'network page copy' })
    const fetchMock = vi.fn(() => Promise.resolve(networkResponse))
    const worker = createWorker([], fetchMock)
    const request = navigateRequest('/articles/sample')
    const result = await dispatchFetch(
      worker,
      request,
      Promise.resolve(undefined),
    )

    expect(result).toEqual({
      handled: true,
      response: networkResponse,
      fetchInputs: [request],
      cacheEntries: [['/index.html', 'network page copy']],
      events: ['open', 'put:/index.html'],
    })
  })

  it('falls back to the cached app shell when the navigation request fails', async () => {
    const events: string[] = []
    const fetchMock = vi.fn(() => {
      events.push('fetch')
      return Promise.reject(new TypeError('network failure'))
    })
    const worker = createWorker([], fetchMock, events)
    worker.cacheEntries.set('/index.html', 'cached app shell')
    const request = navigateRequest('/articles/sample')
    const result = await dispatchFetch(worker, request)

    expect(result).toEqual({
      handled: true,
      response: 'cached app shell',
      fetchInputs: [request],
      cacheEntries: [['/index.html', 'cached app shell']],
      events: ['fetch', 'match:/index.html'],
    })
  })

  it('uses the cached app shell when the preload request rejects', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(createResponse()))
    const worker = createWorker([], fetchMock)
    worker.cacheEntries.set('/index.html', 'cached app shell')
    const request = navigateRequest('/articles/sample')
    const result = await dispatchFetch(
      worker,
      request,
      Promise.reject(new TypeError('network failure')),
    )

    expect(result).toEqual({
      handled: true,
      response: 'cached app shell',
      fetchInputs: [],
      cacheEntries: [['/index.html', 'cached app shell']],
      events: ['match:/index.html'],
    })
  })

  it('returns the network page when writing the cache fails', async () => {
    const events: string[] = []
    const networkResponse = createResponse()
    const fetchMock = vi.fn(() => {
      events.push('fetch')
      return Promise.resolve(networkResponse)
    })
    const worker = createWorker([], fetchMock, events)
    worker.cache.put.mockRejectedValueOnce(new TypeError('cache unavailable'))
    const request = navigateRequest('/articles/sample')
    const result = await dispatchFetch(worker, request)

    expect(result).toEqual({
      handled: true,
      response: networkResponse,
      fetchInputs: [request],
      cacheEntries: [],
      events: ['fetch', 'open'],
    })
  })

  it('uses a cached asset when the server returns a non-ok response', async () => {
    const events: string[] = []
    const networkResponse = createResponse({ ok: false })
    const fetchMock = vi.fn(() => Promise.resolve(networkResponse))
    const worker = createWorker([], fetchMock, events)
    worker.cacheEntries.set('/assets/old-chunk.js', 'cached old chunk')
    const request: WorkerRequest = {
      url: 'https://site.example.test/assets/old-chunk.js',
      method: 'GET',
      mode: 'cors',
    }
    const result = await dispatchFetch(worker, request)

    expect(result).toEqual({
      handled: true,
      response: 'cached old chunk',
      fetchInputs: [request],
      cacheEntries: [['/assets/old-chunk.js', 'cached old chunk']],
      events: ['match:/assets/old-chunk.js'],
    })
  })

  it('returns a non-ok server response when the cache has no asset', async () => {
    const events: string[] = []
    const networkResponse = createResponse({ ok: false })
    const fetchMock = vi.fn(() => Promise.resolve(networkResponse))
    const worker = createWorker([], fetchMock, events)
    const request: WorkerRequest = {
      url: 'https://site.example.test/assets/missing.js',
      method: 'GET',
      mode: 'cors',
    }
    const result = await dispatchFetch(worker, request)

    expect(result).toEqual({
      handled: true,
      response: networkResponse,
      fetchInputs: [request],
      cacheEntries: [],
      events: ['match:/assets/missing.js'],
    })
  })

  it('returns a fresh network asset before a cached copy', async () => {
    const events: string[] = []
    const networkResponse = createResponse()
    const fetchMock = vi.fn(() => {
      events.push('fetch')
      return Promise.resolve(networkResponse)
    })
    const worker = createWorker([], fetchMock, events)
    worker.cacheEntries.set('/manifest.webmanifest', 'cached manifest')
    const request: WorkerRequest = {
      url: 'https://site.example.test/manifest.webmanifest',
      method: 'GET',
      mode: 'cors',
    }
    const result = await dispatchFetch(worker, request)

    expect(result).toEqual({
      handled: true,
      response: networkResponse,
      fetchInputs: [request],
      cacheEntries: [['/manifest.webmanifest', 'cached manifest']],
      events: ['fetch'],
    })
  })

  it('uses a cached asset when the network request fails', async () => {
    const events: string[] = []
    const fetchMock = vi.fn(() => {
      events.push('fetch')
      return Promise.reject(new TypeError('network unavailable'))
    })
    const worker = createWorker([], fetchMock, events)
    worker.cacheEntries.set('/manifest.webmanifest', 'cached manifest')
    const request: WorkerRequest = {
      url: 'https://site.example.test/manifest.webmanifest',
      method: 'GET',
      mode: 'cors',
    }
    const result = await dispatchFetch(worker, request)

    expect(result).toEqual({
      handled: true,
      response: 'cached manifest',
      fetchInputs: [request],
      cacheEntries: [['/manifest.webmanifest', 'cached manifest']],
      events: ['fetch', 'match:/manifest.webmanifest'],
    })
  })

  it('does not handle API or WebSocket requests', async () => {
    const events: string[] = []
    const fetchMock = vi.fn(() => {
      events.push('fetch')
      return Promise.resolve(createResponse())
    })
    const worker = createWorker([], fetchMock, events)
    const apiRequest = dispatchFetch(worker, {
      url: 'https://site.example.test/api/sync/document',
      method: 'GET',
      mode: 'cors',
    })
    const websocketRequest = dispatchFetch(worker, {
      url: 'wss://site.example.test/api/sync/document',
      method: 'GET',
      mode: 'websocket',
    })

    expect(await Promise.all([apiRequest, websocketRequest])).toEqual([
      {
        handled: false,
        response: undefined,
        fetchInputs: [],
        cacheEntries: [],
        events: [],
      },
      {
        handled: false,
        response: undefined,
        fetchInputs: [],
        cacheEntries: [],
        events: [],
      },
    ])
  })
})
