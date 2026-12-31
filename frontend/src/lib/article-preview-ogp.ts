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
  if (imageUrl.origin === articleOrigin) {
    imageUrl.protocol = preview.protocol
    imageUrl.hostname = preview.hostname
    imageUrl.port = preview.port
  }

  imageUrl.searchParams.set('preview_ogp_request', requestId)
  return imageUrl.toString()
}
