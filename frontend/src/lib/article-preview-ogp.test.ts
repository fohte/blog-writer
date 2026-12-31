import { describe, expect, it } from 'vitest'

import { resolvePreviewOgpImageUrl } from '#lib/article-preview-ogp'

function withoutRefreshQuery(value: string) {
  const url = new URL(value)
  url.searchParams.delete('preview_ogp_request')
  return url.toString()
}

function summarizeImageUrls(first: string, second: string) {
  return {
    first: withoutRefreshQuery(first),
    second: withoutRefreshQuery(second),
    refreshIdsDiffer:
      new URL(first).searchParams.get('preview_ogp_request') !==
      new URL(second).searchParams.get('preview_ogp_request'),
  }
}

describe('resolvePreviewOgpImageUrl', () => {
  it('uses the preview origin for an image from the published article origin', () => {
    const imageUrl = resolvePreviewOgpImageUrl(
      'https://blog.example.test/images/sample.png?size=large',
      'https://preview.example.test/posts/sample',
      'https://blog.example.test/posts/{slug}',
    )

    expect(withoutRefreshQuery(imageUrl)).toEqual(
      'https://preview.example.test/images/sample.png?size=large',
    )
  })

  it('keeps an image from another origin and gives each request a fresh URL', () => {
    const first = resolvePreviewOgpImageUrl(
      'https://assets.example.test/images/sample.png?size=large',
      'https://preview.example.test/posts/sample',
      'https://blog.example.test/posts/{slug}',
    )
    const second = resolvePreviewOgpImageUrl(
      'https://assets.example.test/images/sample.png?size=large',
      'https://preview.example.test/posts/sample',
      'https://blog.example.test/posts/{slug}',
    )

    expect(summarizeImageUrls(first, second)).toEqual({
      first: 'https://assets.example.test/images/sample.png?size=large',
      second: 'https://assets.example.test/images/sample.png?size=large',
      refreshIdsDiffer: true,
    })
  })

  it('rejects an image URL that cannot be opened', () => {
    expect(
      resolvePreviewOgpImageUrl(
        'not a url',
        'https://preview.example.test/posts/sample',
        'https://blog.example.test/posts/{slug}',
      ),
    ).toEqual(undefined)
  })
})
