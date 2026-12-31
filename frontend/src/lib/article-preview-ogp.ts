export function resolvePreviewOgpImageUrl(
  image: string,
  previewUrl: string,
  articleUrlTemplate: string,
  requestId: string,
): string | undefined {
  if (
    !URL.canParse(image) ||
    !URL.canParse(previewUrl) ||
    !URL.canParse(articleUrlTemplate)
  )
    return undefined

  const imageUrl = new URL(image)
  const preview = new URL(previewUrl)
  const articleOrigin = new URL(articleUrlTemplate).origin
  if (imageUrl.origin !== articleOrigin && imageUrl.origin !== preview.origin)
    return image

  const separator = imageUrl.search === '' ? '?' : '&'

  return `${preview.origin}${imageUrl.pathname}${imageUrl.search}${separator}preview_ogp_request=${encodeURIComponent(requestId)}${imageUrl.hash}`
}
