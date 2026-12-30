import type { OgpResponse } from '#lib/ogp-api'

export interface MdxCardLinkPreviewProps {
  acquisition?: 'loading' | 'success' | 'unavailable' | 'error' | undefined
  editorLayout?: boolean | undefined
  href: string
  manual?:
    | Readonly<{
        description?: string
        image?: string
        title?: string
      }>
    | undefined
  onSpecify?: (() => void) | undefined
  ogp?: OgpResponse | undefined
}

function cardUrl(href: string): URL | null {
  const parsed = URL.canParse(href) ? new URL(href) : null
  return parsed && (parsed.protocol === 'https:' || parsed.protocol === 'http:')
    ? parsed
    : null
}

function collapseDescription(description: string): string {
  const value = description.substring(0, 80)
  return description === value ? value : `${value}…`
}

export function createMdxCardLinkPreview({
  acquisition,
  editorLayout = false,
  href,
  manual,
  onSpecify,
  ogp,
}: MdxCardLinkPreviewProps): HTMLElement {
  const url = cardUrl(href)
  const manualImage =
    manual?.image !== undefined && manual.image.length > 0
      ? safeImageUrl(manual.image)
      : undefined
  const hasManualOverride =
    (manual?.title !== undefined && manual.title.length > 0) ||
    (manual?.description !== undefined && manual.description.length > 0) ||
    manualImage !== undefined
  const card = document.createElement('a')
  card.className = editorLayout
    ? 'flex items-center gap-4 overflow-hidden border border-border px-4 py-4 no-underline transition-colors hover:border-muted-foreground sm:gap-6'
    : 'my-4 flex items-center justify-center gap-6 overflow-hidden border border-border px-4 py-4 no-underline transition-colors hover:border-muted-foreground'
  card.dataset['mdxCardLink'] = ''
  card.draggable = false
  card.href = href
  card.target = '_blank'
  card.rel = 'noopener noreferrer'

  const imageUrl =
    manualImage ??
    (ogp?.available === true && ogp.image !== null && ogp.image.length > 0
      ? ogp.image
      : undefined)
  if (imageUrl !== undefined) {
    const imageBox = document.createElement('div')
    imageBox.className = editorLayout
      ? 'flex h-18 w-26 flex-none items-center justify-center sm:h-28 sm:w-50'
      : 'flex max-w-[min(40%,250px)] min-w-[min(20%,150px)] items-center justify-center'
    const image = document.createElement('img')
    image.className = editorLayout
      ? 'h-full w-full object-cover'
      : 'h-full max-h-[200px] object-cover'
    image.alt = ''
    image.draggable = false
    image.referrerPolicy = 'no-referrer'
    image.src = imageUrl
    image.addEventListener(
      'error',
      () => {
        imageBox.remove()
      },
      { once: true },
    )
    imageBox.append(image)
    card.append(imageBox)
  }

  const details = document.createElement('div')
  details.className = 'flex-1'
  const title = document.createElement('p')
  title.className =
    'font-[family-name:var(--font-mono-ui)] text-[15px] font-bold'
  title.textContent =
    manual?.title !== undefined && manual.title.length > 0
      ? manual.title
      : ogp?.available === true && ogp.title !== null && ogp.title.length > 0
        ? ogp.title
        : href
  details.append(title)

  const domain = document.createElement('p')
  domain.className = 'text-sm text-muted-foreground'
  domain.textContent = url?.hostname ?? href
  details.append(domain)

  if (
    (manual?.description !== undefined && manual.description.length > 0) ||
    (ogp?.available === true &&
      ogp.description !== null &&
      ogp.description.length > 0)
  ) {
    const description = document.createElement('p')
    description.className = 'mt-1 text-xs text-muted-foreground-strong'
    const manualDescription = manual?.description
    description.textContent = collapseDescription(
      manualDescription !== undefined && manualDescription.length > 0
        ? manualDescription
        : (ogp?.description ?? ''),
    )
    details.append(description)
  }

  card.append(details)
  const content = document.createElement('div')
  content.append(card)

  if (
    (acquisition === 'error' || acquisition === 'unavailable') &&
    !hasManualOverride
  ) {
    const notice = document.createElement('div')
    notice.className =
      'flex min-h-9 items-center gap-3 border border-t-0 border-border bg-muted px-3 py-1.5 text-xs text-muted-foreground sm:gap-3'
    notice.setAttribute('role', 'status')
    const message = document.createElement('span')
    message.className = 'flex-1'
    message.innerHTML =
      '<span class="font-[family-name:var(--font-mono-ui)] text-destructive">!</span> ページの情報を取得できませんでした'
    notice.append(message)
    if (onSpecify) {
      const button = document.createElement('button')
      button.className =
        'h-11 px-2 text-xs text-foreground underline underline-offset-4'
      button.textContent = '内容を指定'
      button.type = 'button'
      button.addEventListener('mousedown', (event) => {
        event.stopPropagation()
      })
      button.addEventListener('click', (event) => {
        event.preventDefault()
        event.stopPropagation()
        onSpecify()
      })
      notice.append(button)
    }
    content.append(notice)
  }

  return content
}

function safeImageUrl(value: string): string | undefined {
  if (!/^https?:\/\//iu.test(value) || !URL.canParse(value)) return undefined
  const url = new URL(value)
  return url.protocol === 'http:' || url.protocol === 'https:'
    ? value
    : undefined
}
