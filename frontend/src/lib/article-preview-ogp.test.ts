import { describe, expect, it } from 'vitest'

import { resolvePreviewOgpImageUrl } from '#lib/article-preview-ogp'

describe('resolvePreviewOgpImageUrl', () => {
  it.each([
    {
      case: 'a published-origin image with an encoded query',
      image:
        'https://blog.example.test/images/sample.png?caption=two%20words&mode=a%2Bb',
      expected:
        'https://preview.example.test/images/sample.png?caption=two%20words&mode=a%2Bb&preview_ogp_request=request-first',
    },
    {
      case: 'a published-origin image without a query',
      image: 'https://blog.example.test/images/sample.png',
      expected:
        'https://preview.example.test/images/sample.png?preview_ogp_request=request-first',
    },
    {
      case: 'a published-origin image with a fragment',
      image: 'https://blog.example.test/images/sample.png#crop',
      expected:
        'https://preview.example.test/images/sample.png?preview_ogp_request=request-first#crop',
    },
    {
      case: 'a preview-origin image',
      image: 'https://preview.example.test/images/sample.png?size=large',
      expected:
        'https://preview.example.test/images/sample.png?size=large&preview_ogp_request=request-first',
    },
  ])('adds a request identifier to $case', ({ image, expected }) => {
    expect(
      resolvePreviewOgpImageUrl(
        image,
        'https://preview.example.test/posts/sample',
        'https://blog.example.test/posts/{slug}',
        'request-first',
      ),
    ).toEqual(expected)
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
