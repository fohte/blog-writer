import { describe, expect, it, vi } from 'vitest'

import {
  ExportApiError,
  ExportConflictError,
  getArticlePulls,
  getExportArticleFile,
  getExportArticlePreview,
  getExportDestinations,
  getFrontmatterFieldImages,
  publishArticle,
  startArticlePublication,
} from '#lib/article-export-api'

const destination = {
  id: 'sample-site',
  repository: 'example/site',
  base_branch: 'main',
  path_template: 'posts/{slug}.md',
  article_url_template: null,
  format: 'markdown',
  frontmatter_template: 'title: {{ title }}',
  frontmatter_fields: [
    { key: 'field-one', label: 'First field', type: 'text' },
    { key: 'field-two', label: 'Second field', type: 'list' },
    { key: 'field-three', label: 'Third field', type: 'image' },
  ],
}

function readDestinations(payload: unknown) {
  return getExportDestinations(() =>
    Promise.resolve(Response.json(payload)),
  ).match(
    (value) => ({ result: 'ok', value }),
    (error) => ({ result: 'error', message: error.message }),
  )
}

describe('getArticlePulls', () => {
  function readPulls(payload: unknown) {
    return getArticlePulls(
      () => Promise.resolve(Response.json(payload)),
      'sample-site',
    ).match(
      (value) => ({ result: 'ok', value }),
      (error) => ({ result: 'error', message: error.message }),
    )
  }
  const pull = {
    article_id: 'sample-article',
    number: 14,
    state: 'open',
    url: 'https://github.com/example/site/pull/14',
    published: false,
  }

  it('requests the pull requests of the given destination', async () => {
    const fetcher = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json({ pulls: [] })),
    )
    await getArticlePulls(fetcher, 'sample/site').match(
      () => undefined,
      () => undefined,
    )

    expect(fetcher.mock.calls).toEqual([
      ['/api/export/sample%2Fsite/pulls', {}],
    ])
  })

  it('accepts the pull requests of a destination', async () => {
    const actual = await readPulls({ pulls: [pull] })

    expect(actual).toEqual({ result: 'ok', value: { pulls: [pull] } })
  })

  it('rejects an unknown pull request state', async () => {
    const actual = await readPulls({ pulls: [{ ...pull, state: 'draft' }] })

    expect(actual).toEqual({
      result: 'error',
      message:
        'PR の状態を読み込めませんでした: 応答の形式が正しくありません。',
    })
  })
})

describe('getExportDestinations', () => {
  it('accepts a destination with every field the publish form shows', async () => {
    const actual = await readDestinations({ destinations: [destination] })

    expect(actual).toEqual({
      result: 'ok',
      value: { destinations: [destination] },
    })
  })

  it('accepts a destination without configured frontmatter fields', async () => {
    const destinationWithoutFields = { ...destination, frontmatter_fields: [] }
    const actual = await readDestinations({
      destinations: [destinationWithoutFields],
    })

    expect(actual).toEqual({
      result: 'ok',
      value: { destinations: [destinationWithoutFields] },
    })
  })

  it.each(['repository', 'base_branch', 'path_template', 'frontmatter_fields'])(
    'rejects a destination without %s',
    async (field) => {
      const incomplete = Object.fromEntries(
        Object.entries(destination).filter(([key]) => key !== field),
      )
      const actual = await readDestinations({ destinations: [incomplete] })

      expect(actual).toEqual({
        result: 'error',
        message: '公開先を読み込めませんでした: 応答の形式が正しくありません。',
      })
    },
  )

  it.each([
    ['without a key', { label: 'Sample field', type: 'text' }],
    ['without a label', { key: 'sample-field', type: 'text' }],
    ['without a type', { key: 'sample-field', label: 'Sample field' }],
    [
      'with an unsupported type',
      { key: 'sample-field', label: 'Sample field', type: 'number' },
    ],
    ['with a non-object value', null],
  ] as const)('rejects a frontmatter field %s', async (_case, field) => {
    const actual = await readDestinations({
      destinations: [{ ...destination, frontmatter_fields: [field] }],
    })

    expect(actual).toEqual({
      result: 'error',
      message: '公開先を読み込めませんでした: 応答の形式が正しくありません。',
    })
  })

  it('rejects frontmatter fields that are not an array', async () => {
    const actual = await readDestinations({
      destinations: [{ ...destination, frontmatter_fields: null }],
    })

    expect(actual).toEqual({
      result: 'error',
      message: '公開先を読み込めませんでした: 応答の形式が正しくありません。',
    })
  })
})

describe('getFrontmatterFieldImages', () => {
  it('requests the current image list and returns its directory', async () => {
    const response = {
      directory: 'sample/assets',
      images: [{ name: 'sample-image.svg', url: 'https://example.test/image' }],
    }
    const fetcher = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json(response)),
    )

    const actual = await getFrontmatterFieldImages(
      fetcher,
      'sample-site',
      'image key',
    ).match(
      (value) => ({ result: 'ok', value }),
      (error) => ({ result: 'error', message: error.message }),
    )

    expect(actual).toEqual({ result: 'ok', value: response })
    expect(fetcher.mock.calls).toEqual([
      ['/api/export/sample-site/frontmatter-fields/image%20key/images', {}],
    ])
  })

  it('rejects an image list without its configured directory', async () => {
    const actual = await getFrontmatterFieldImages(
      () => Promise.resolve(Response.json({ images: [] })),
      'sample-site',
      'image-key',
    ).match(
      (value) => ({ result: 'ok', value }),
      (error) => ({ result: 'error', message: error.message }),
    )

    expect(actual).toEqual({
      result: 'error',
      message: '画像を読み込めませんでした: 応答の形式が正しくありません。',
    })
  })
})

describe('article export requests', () => {
  it('starts publication without reading a response body', async () => {
    const fetcher = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response(null, { status: 202 })),
    )
    const result = await startArticlePublication(
      fetcher,
      'sample-site',
      'sample-article',
      {
        slug: 'sample-entry',
        published_at: '2032-04-09T05:16:00+09:00',
        sha: 'fictional-file-sha',
      },
    ).match(
      () => ({ result: 'ok' }),
      (error) => ({ result: 'error', status: error.status }),
    )

    function readOutput() {
      return { calls: fetcher.mock.calls, result }
    }

    expect(readOutput()).toEqual({
      calls: [
        [
          '/api/export/sample-site/articles/sample-article/publication',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              slug: 'sample-entry',
              published_at: '2032-04-09T05:16:00+09:00',
              sha: 'fictional-file-sha',
            }),
          },
        ],
      ],
      result: { result: 'ok' },
    })
  })

  it.each([
    ['invalid request', 400, false, 400],
    ['already running', 423, false, 423],
    ['server failure', 500, false, 500],
    ['changed file', 409, true, 409],
  ])(
    'retains the %s status',
    async (_name, status, conflict, expectedStatus) => {
      const result = await startArticlePublication(
        () =>
          Promise.resolve(
            Response.json({ error: 'request failed' }, { status }),
          ),
        'sample-site',
        'sample-article',
        {
          slug: 'sample-entry',
          published_at: '2032-04-09T05:16:00+09:00',
          sha: 'fictional-file-sha',
        },
      ).match(
        () => ({ conflict: false, status: null }),
        (error) => ({
          conflict: error instanceof ExportConflictError,
          status: error.status,
        }),
      )

      expect(result).toEqual({ conflict, status: expectedStatus })
    },
  )

  it('keeps the HTTP status when an error response is not JSON', async () => {
    const actual = await getExportArticleFile(
      () =>
        Promise.resolve(new Response('Service unavailable', { status: 503 })),
      'sample-site',
      'sample-article',
      'sample-entry',
    ).match(
      () => ({ status: null, message: null }),
      (error) => ({
        cause: error.cause instanceof Error ? error.cause.name : null,
        status: error instanceof ExportApiError ? error.status : null,
        message: error.message,
      }),
    )

    expect(actual).toEqual({
      cause: 'SyntaxError',
      status: 503,
      message:
        '公開先のファイルを読み込めませんでした: 応答を読み取れませんでした。',
    })
  })

  it('recognizes a conflict when a 409 response is not JSON', async () => {
    const actual = await getExportArticleFile(
      () => Promise.resolve(new Response('Conflict', { status: 409 })),
      'sample-site',
      'sample-article',
      'sample-entry',
    ).match(
      () => ({ conflict: false, message: null }),
      (error) => ({
        conflict: error instanceof ExportConflictError,
        message: error.message,
      }),
    )

    expect(actual).toEqual({
      conflict: true,
      message: '公開先のファイルが変更されています。',
    })
  })

  it('accepts the current and published article paths', async () => {
    const response = {
      path: 'posts/current-entry.mdx',
      content: 'content',
      sha: 'file-sha',
      updated_at: '2031-04-07T05:16:00Z',
      pull_request: {
        number: 14,
        url: 'https://github.example/pull/14',
        state: 'open',
      },
      published: {
        path: 'posts/published-entry.mdx',
        date: '2030-12-31',
      },
    }
    const fetcher = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json(response)),
    )

    const actual = await getExportArticleFile(
      fetcher,
      'sample-site',
      'sample-article',
      'current-entry',
    ).match(
      (value) => ({ result: 'ok', value }),
      (error) => ({ result: 'error', message: error.message }),
    )

    expect(actual).toEqual({ result: 'ok', value: response })
  })

  it('uses the resolved date and slug for diff requests', async () => {
    const fetcher = vi.fn<typeof fetch>(() =>
      Promise.resolve(
        Response.json({
          path: null,
          content: null,
          sha: null,
          updated_at: null,
          pull_request: null,
          published: null,
        }),
      ),
    )
    await getExportArticleFile(
      fetcher,
      'sample-site',
      'sample-article',
      'article',
      '2031-04-07',
    ).match(
      () => undefined,
      () => undefined,
    )

    expect(fetcher.mock.calls).toEqual([
      [
        '/api/export/sample-site/articles/sample-article?slug=article&date=2031-04-07',
        {},
      ],
    ])
  })

  it.each([
    [{ status: 'building' }, { status: 'building' }],
    [
      { status: 'failed', log_url: null },
      { status: 'failed', log_url: null },
    ],
    [
      { status: 'ready', url: 'https://preview.example.test/entry' },
      { status: 'ready', url: 'https://preview.example.test/entry' },
    ],
  ])('reads preview state', async (preview, expected) => {
    const fetcher = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json({ preview })),
    )

    const actual = await getExportArticlePreview(
      fetcher,
      'sample-site',
      'sample-article',
      'entry',
      '2031-04-07',
    ).match(
      (response) => ({ result: 'ok', value: response }),
      (error) => ({ result: 'error', message: error.message }),
    )

    expect(actual).toEqual({ result: 'ok', value: { preview: expected } })
    expect(fetcher.mock.calls).toEqual([
      [
        '/api/export/sample-site/articles/sample-article/preview?slug=entry&date=2031-04-07',
        {},
      ],
    ])
  })

  it('accepts an absent preview state', async () => {
    const actual = await getExportArticlePreview(
      () => Promise.resolve(Response.json({ preview: null })),
      'sample-site',
      'sample-article',
      'entry',
    ).match(
      (response) => ({ result: 'ok', value: response }),
      (error) => ({ result: 'error', message: error.message }),
    )

    expect(actual).toEqual({ result: 'ok', value: { preview: null } })
  })

  it('publishes the same resolved date and slug used for diff requests', async () => {
    const fetcher = vi.fn<typeof fetch>(() =>
      Promise.resolve(Response.json({ url: 'https://github.example/pull/1' })),
    )
    await publishArticle(fetcher, 'sample-site', 'sample-article', {
      date: '2031-04-07',
      slug: 'article',
      content: 'content',
      sha: null,
    }).match(
      () => undefined,
      () => undefined,
    )

    expect(fetcher.mock.calls).toEqual([
      [
        '/api/export/sample-site/articles/sample-article',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            date: '2031-04-07',
            slug: 'article',
            content: 'content',
            sha: null,
          }),
        },
      ],
    ])
  })
})
