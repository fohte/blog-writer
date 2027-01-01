import {
  createMarkdownImageCaption,
  type MarkdownImageCaptionProps,
  updateMarkdownImageCaption,
} from '#components/markdown-image-caption'

export interface MarkdownImagePreviewProps {
  alt: string
  source: string
  src: string
  failed?: boolean
  withCaption?: boolean
}

export interface MarkdownImageCaptionPreviewProps extends Pick<
  MarkdownImagePreviewProps,
  'alt' | 'source' | 'src'
> {
  caption: MarkdownImageCaptionProps
}

export function createMarkdownImagePreview({
  alt,
  source,
  src,
  failed = false,
  withCaption = false,
}: MarkdownImagePreviewProps): HTMLElement {
  const fallback = () => {
    const code = document.createElement('code')
    code.className =
      'block break-words whitespace-pre-wrap rounded-md border bg-muted/40 p-3 text-sm'
    code.textContent = source
    return code
  }
  if (failed && !withCaption) return fallback()
  const figure = document.createElement('figure')
  figure.className = withCaption
    ? 'flex flex-col items-stretch gap-2 py-2'
    : 'flex justify-center py-2'
  const media = withCaption ? document.createElement('div') : figure
  if (withCaption) media.className = 'flex justify-center'
  if (failed) {
    media.append(fallback())
    figure.append(media)
    return figure
  }
  const image = document.createElement('img')
  image.alt = alt
  image.className = 'max-h-128 max-w-full rounded-md object-contain'
  image.referrerPolicy = 'no-referrer'
  image.setAttribute('src', src)
  image.addEventListener(
    'error',
    () => {
      if (withCaption) image.replaceWith(fallback())
      else figure.replaceChildren(fallback())
    },
    { once: true },
  )
  media.append(image)
  if (withCaption) figure.append(media)
  return figure
}

export function updateMarkdownImagePreview(
  figure: HTMLElement,
  {
    alt,
    source,
    src,
  }: Pick<MarkdownImagePreviewProps, 'alt' | 'source' | 'src'>,
) {
  const image = figure.querySelector('img')
  if (image) {
    if (image.alt !== alt) image.alt = alt
    if (image.getAttribute('src') !== src) image.setAttribute('src', src)
  }
  const code = figure.querySelector('code')
  if (code) code.textContent = source
}

export function createMarkdownImageCaptionPreview({
  alt,
  caption,
  source,
  src,
}: MarkdownImageCaptionPreviewProps): HTMLElement {
  const figure = createMarkdownImagePreview({
    alt,
    source,
    src,
    withCaption: true,
  })
  figure.append(createMarkdownImageCaption(caption))
  return figure
}

export function updateMarkdownImageCaptionPreview(
  figure: HTMLElement,
  { alt, caption, source, src }: MarkdownImageCaptionPreviewProps,
) {
  updateMarkdownImagePreview(figure, { alt, source, src })
  const captionElement = figure.querySelector<HTMLElement>('figcaption')
  if (captionElement) updateMarkdownImageCaption(captionElement, caption)
}
