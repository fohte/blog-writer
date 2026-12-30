import { Button } from '@fohte/ui/button'
import type { KeyboardEvent, MouseEvent } from 'react'
import { useEffect, useState } from 'react'

import type { MdxCardLinkPreviewProps } from '#components/mdx-card-link-preview'
import { MdxCardLinkPreviewView } from '#components/mdx-card-link-preview-view'

type CardLinkEditorValues = Readonly<{
  description: string
  image: string
  title: string
}>

type CardLinkEditorField = keyof CardLinkEditorValues

export interface MdxCardLinkEditorProps {
  acquisition: NonNullable<MdxCardLinkPreviewProps['acquisition']>
  href: string
  manual: MdxCardLinkPreviewProps['manual']
  ogp: MdxCardLinkPreviewProps['ogp']
  onChange: (field: CardLinkEditorField, value: string) => void
  onClose: () => void
  onHistory: (action: 'redo' | 'undo') => void
  onReset: (field: CardLinkEditorField) => void
}

function currentValues(
  manual: MdxCardLinkEditorProps['manual'],
): CardLinkEditorValues {
  return {
    description: manual?.description ?? '',
    image: manual?.image ?? '',
    title: manual?.title ?? '',
  }
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//iu.test(value) && URL.canParse(value)
}

function stopClick(event: MouseEvent<HTMLElement>) {
  event.stopPropagation()
}

export function MdxCardLinkEditor({
  acquisition,
  href,
  manual,
  ogp,
  onChange,
  onClose,
  onHistory,
  onReset,
}: MdxCardLinkEditorProps) {
  const [values, setValues] = useState(() => currentValues(manual))

  useEffect(() => {
    setValues(currentValues(manual))
  }, [manual?.description, manual?.image, manual?.title])

  const change = (field: CardLinkEditorField, value: string) => {
    setValues((current) => ({ ...current, [field]: value }))
    onChange(field, value)
  }
  const keyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
      return
    }
    if (event.nativeEvent.isComposing) return

    const redo =
      (event.metaKey || event.ctrlKey) &&
      ((event.shiftKey && event.key.toLowerCase() === 'z') ||
        (!event.metaKey && event.key.toLowerCase() === 'y'))
    const undo =
      (event.metaKey || event.ctrlKey) &&
      !event.shiftKey &&
      event.key.toLowerCase() === 'z'
    if (!redo && !undo) return
    event.preventDefault()
    event.stopPropagation()
    onHistory(redo ? 'redo' : 'undo')
  }
  const imageInvalid = values.image.length > 0 && !isHttpUrl(values.image)

  return (
    <section
      aria-label="カードの内容"
      className="fixed inset-0 z-50 flex flex-col overflow-y-auto border border-border bg-background text-foreground sm:static sm:z-auto sm:overflow-visible sm:bg-muted"
      onClick={stopClick}
      onKeyDown={keyDown}
      role="group"
    >
      <header className="flex h-13 shrink-0 items-center gap-2 border-b border-border pr-2 pl-4.5 sm:h-auto sm:gap-3.5 sm:border-0 sm:px-3.5 sm:pt-3 sm:pb-0">
        <h2 className="flex-1 text-base font-bold sm:card-link-editor-small-text">
          カードの内容
        </h2>
        <Button
          className="h-11 rounded-none border-0 border-border px-3 text-sm sm:h-8 sm:border sm:px-2.5 sm:text-xs"
          onClick={onClose}
          size="sm"
          type="button"
          variant="outline"
        >
          閉じる <kbd className="ml-1 hidden sm:inline">Esc</kbd>
        </Button>
      </header>

      <div className="flex flex-col gap-4 px-4.5 pt-4 pb-4 text-sm card-link-editor-mobile-line-height sm:gap-3 sm:px-3.5 sm:pt-3 sm:pb-3.5 sm:card-link-editor-small-text">
        <MdxCardLinkPreviewView
          acquisition={acquisition}
          editorLayout
          href={href}
          manual={manual}
          ogp={ogp}
        />

        <div className="flex flex-col gap-4 sm:grid sm:card-link-editor-fields-grid sm:gap-x-3 sm:gap-y-2.5">
          <div className="flex flex-col gap-1.5 sm:contents">
            <label
              className="text-muted-foreground sm:card-link-editor-label-align"
              htmlFor="card-link-title"
            >
              タイトル
            </label>
            <div className="flex min-w-0 flex-col gap-1">
              <input
                autoFocus
                className={`h-11 w-full border bg-muted px-3 text-base outline-none sm:h-auto sm:bg-background sm:px-2.5 sm:py-1.5 sm:card-link-editor-small-text ${values.title.length > 0 ? 'border-foreground' : 'border-border focus:border-foreground'}`}
                id="card-link-title"
                onChange={(event) => {
                  change('title', event.currentTarget.value)
                }}
                placeholder={ogp?.available === true ? (ogp.title ?? '') : ''}
                value={values.title}
              />
              {values.title.length > 0 ? (
                <div className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground sm:flex-row sm:items-center sm:gap-3">
                  <span className="overflow-hidden text-ellipsis whitespace-nowrap sm:flex-1">
                    自動取得: {ogp?.available === true ? (ogp.title ?? '') : ''}
                  </span>
                  <button
                    className="h-11 self-start border border-border px-3.5 text-sm text-foreground underline underline-offset-4 sm:h-auto sm:border-0 sm:px-0 sm:text-xs"
                    onClick={() => {
                      setValues((current) => ({ ...current, title: '' }))
                      onReset('title')
                    }}
                    type="button"
                  >
                    自動取得に戻す
                  </button>
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-1.5 sm:contents">
            <label
              className="text-muted-foreground sm:card-link-editor-label-align"
              htmlFor="card-link-description"
            >
              説明文
            </label>
            <textarea
              className="min-h-20 w-full resize-none border border-border bg-muted px-3 py-2 text-base card-link-editor-mobile-line-height outline-none focus:border-foreground sm:h-14 sm:min-h-14 sm:bg-background sm:px-2.5 sm:py-1.5 sm:card-link-editor-small-text"
              id="card-link-description"
              onChange={(event) => {
                change('description', event.currentTarget.value)
              }}
              placeholder={
                ogp?.available === true ? (ogp.description ?? '') : ''
              }
              rows={3}
              value={values.description}
            />
          </div>

          <div className="flex flex-col gap-1.5 sm:contents">
            <label
              className="text-muted-foreground sm:card-link-editor-label-align"
              htmlFor="card-link-image"
            >
              画像 URL
            </label>
            <div className="flex min-w-0 flex-col gap-1">
              <input
                aria-invalid={imageInvalid}
                className={`h-11 w-full border bg-muted px-3 text-base outline-none sm:h-auto sm:bg-background sm:px-2.5 sm:py-1.5 sm:card-link-editor-small-text ${imageInvalid ? 'border-destructive' : 'border-border focus:border-foreground'}`}
                id="card-link-image"
                onChange={(event) => {
                  change('image', event.currentTarget.value)
                }}
                placeholder={ogp?.available === true ? (ogp.image ?? '') : ''}
                value={values.image}
              />
              {imageInvalid ? (
                <p className="text-xs text-destructive" role="alert">
                  <span className="font-mono">!</span> http:// か https://
                  で始まる URL
                  を入れてください。直すまでは自動取得の画像を使います。
                </p>
              ) : null}
            </div>
          </div>
        </div>

        <p className="text-xs text-muted-foreground">
          空欄の項目は、自動取得した内容 (灰色の文字)
          を使います。指定した内容は、公開すると同じ URL
          のほかのカードにも反映されます。
        </p>
      </div>
    </section>
  )
}
