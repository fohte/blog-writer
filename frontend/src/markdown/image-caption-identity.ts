import type { MarkdownImageData } from '#markdown/image-data'

export type MarkdownImageCaptionOccurrence = Readonly<{
  image: MarkdownImageData
  id: string
  occurrence: number
}>

export function markdownImageCaptionId(src: string, occurrence: number) {
  return `image-caption:${src}:${String(occurrence)}`
}
