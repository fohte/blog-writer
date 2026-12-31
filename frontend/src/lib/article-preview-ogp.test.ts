import { describe, expect, it } from 'vitest'

import { resolvePreviewOgpImageUrl } from '#lib/article-preview-ogp'

describe('resolvePreviewOgpImageUrl', () => {
  it('uses the preview origin and preserves the image query when origins match', () => {
    expect(
      resolvePreviewOgpImageUrl(
        'https://blog.example.test/images/sample.png?caption=two%20words&mode=a%2Bb',
        'https://preview.example.test/posts/sample',
        'https://blog.example.test/posts/{slug}',
        'request-first',
      ),
    ).toEqual(
      'https://preview.example.test/images/sample.png?caption=two%20words&mode=a%2Bb&preview_ogp_request=request-first',
    )
  })

  it('keeps a signed image URL from another origin unchanged', () => {
    const imageUrl =
      'https://assets.example.test/images/sample.png?signature=two%20words&token=a%2Bb'

    expect(
      resolvePreviewOgpImageUrl(
        imageUrl,
        'https://preview.example.test/posts/sample',
        'https://blog.example.test/posts/{slug}',
        'request-first',
      ),
    ).toEqual(imageUrl)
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
