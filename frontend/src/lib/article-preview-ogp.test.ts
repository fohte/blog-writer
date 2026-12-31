import { describe, expect, it } from 'vitest'

import { resolvePreviewOgpImageUrl } from '#lib/article-preview-ogp'

function resolveExternalImageUrls() {
  return [
    resolvePreviewOgpImageUrl(
      'https://assets.example.test/images/sample.png?size=large',
      'https://preview.example.test/posts/sample',
      'https://blog.example.test/posts/{slug}',
      'request-first',
    ),
    resolvePreviewOgpImageUrl(
      'https://assets.example.test/images/sample.png?size=large',
      'https://preview.example.test/posts/sample',
      'https://blog.example.test/posts/{slug}',
      'request-second',
    ),
  ]
}

describe('resolvePreviewOgpImageUrl', () => {
  it('uses the preview origin for an image from the published article origin', () => {
    expect(
      resolvePreviewOgpImageUrl(
        'https://blog.example.test/images/sample.png?size=large',
        'https://preview.example.test/posts/sample',
        'https://blog.example.test/posts/{slug}',
        'request-first',
      ),
    ).toEqual(
      'https://preview.example.test/images/sample.png?size=large&preview_ogp_request=request-first',
    )
  })

  it('keeps an image from another origin and gives each request a fresh URL', () => {
    expect(resolveExternalImageUrls()).toEqual([
      'https://assets.example.test/images/sample.png?size=large&preview_ogp_request=request-first',
      'https://assets.example.test/images/sample.png?size=large&preview_ogp_request=request-second',
    ])
  })

  it('rejects an image URL that cannot be opened', () => {
    expect(
      resolvePreviewOgpImageUrl(
        'not a url',
        'https://preview.example.test/posts/sample',
        'https://blog.example.test/posts/{slug}',
        'request-first',
      ),
    ).toEqual(undefined)
  })
})
