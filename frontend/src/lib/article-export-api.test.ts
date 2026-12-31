import { describe, expect, it, vi } from 'vitest'

import {
  getArticlePulls,
  getExportArticleFile,
  getExportDestinations,
  getFrontmatterFieldImages,
  publishArticle,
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
  it('accepts the current and published article paths', async () => {
    const response = {
      path: 'posts/current-entry.mdx',
      content: 'content',
      sha: 'file-sha',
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
