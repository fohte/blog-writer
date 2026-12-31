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
  if (imageUrl.origin !== articleOrigin) return image

  const authorityStart = image.indexOf('://') + 3
  const suffixOffset = image.slice(authorityStart).search(/[/?#]/)
  const suffix =
    suffixOffset === -1 ? '' : image.slice(authorityStart + suffixOffset)
  const hashOffset = suffix.indexOf('#')
  const pathAndQuery = hashOffset === -1 ? suffix : suffix.slice(0, hashOffset)
  const hash = hashOffset === -1 ? '' : suffix.slice(hashOffset)
  const separator = pathAndQuery.includes('?')
    ? /[?&]$/.test(pathAndQuery)
      ? ''
      : '&'
    : '?'

  return `${preview.origin}${pathAndQuery}${separator}preview_ogp_request=${encodeURIComponent(requestId)}${hash}`
}
