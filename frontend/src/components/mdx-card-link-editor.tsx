import { Button } from '@fohte/ui/button'
import { Input } from '@fohte/ui/input'
import { Textarea } from '@fohte/ui/textarea'
import type { KeyboardEvent, MouseEvent } from 'react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import {
  isHttpUrl,
  type MdxCardLinkPreviewProps,
} from '#components/mdx-card-link-preview'
import { MdxCardLinkPreviewView } from '#components/mdx-card-link-preview-view'

type CardLinkEditorValues = Readonly<{
  description: string
  image: string
  title: string
}>

type CardLinkEditorField = keyof CardLinkEditorValues
type TextareaSelection = Readonly<{
  direction: HTMLTextAreaElement['selectionDirection']
  end: number
  start: number
}>

export interface MdxCardLinkEditorProps {
  acquisition: NonNullable<MdxCardLinkPreviewProps['acquisition']>
  focusPending: boolean
  href: string
  manual: MdxCardLinkPreviewProps['manual']
  ogp: MdxCardLinkPreviewProps['ogp']
  onChange: (field: CardLinkEditorField, value: string) => void
  onClose: () => void
  onFocusConsumed: () => void
  onHistory: (action: 'redo' | 'undo') => void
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

function stopClick(event: MouseEvent<HTMLElement>) {
  event.stopPropagation()
}

function automaticValue(value: string | null | undefined): string {
  return value ?? ''
}

export function MdxCardLinkEditor({
  acquisition,
  focusPending,
  href,
  manual,
  ogp,
  onChange,
  onClose,
  onFocusConsumed,
  onHistory,
}: MdxCardLinkEditorProps) {
  const [values, setValues] = useState(() => currentValues(manual))
  const titleRef = useRef<HTMLInputElement>(null)
  const descriptionRef = useRef<HTMLTextAreaElement>(null)
  const imageRef = useRef<HTMLInputElement>(null)
  const pendingDescriptionSelection = useRef<TextareaSelection | null>(null)

  useEffect(() => {
    setValues(currentValues(manual))
  }, [manual?.description, manual?.image, manual?.title])

  useLayoutEffect(() => {
    if (!focusPending) return
    titleRef.current?.focus({ preventScroll: true })
    onFocusConsumed()
  }, [focusPending, onFocusConsumed])

  useLayoutEffect(() => {
    const selection = pendingDescriptionSelection.current
    const textarea = descriptionRef.current
    if (!selection || !textarea) return
    pendingDescriptionSelection.current = null
    textarea.setSelectionRange(
      selection.start,
      selection.end,
      selection.direction,
    )
  }, [values.description])

  const change = (field: CardLinkEditorField, value: string) => {
    setValues((current) => ({ ...current, [field]: value }))
    onChange(field, value)
  }
  const reset = (field: CardLinkEditorField) => {
    change(field, '')
    const input =
      field === 'title'
        ? titleRef.current
        : field === 'description'
          ? descriptionRef.current
          : imageRef.current
    input?.focus({ preventScroll: true })
  }
  const descriptionChange = (textarea: HTMLTextAreaElement) => {
    const source = textarea.value
    const start = textarea.selectionStart
    const end = textarea.selectionEnd
    const value = source.replace(/[\r\n]+/gu, ' ')
    if (value !== source) {
      pendingDescriptionSelection.current = {
        direction: textarea.selectionDirection,
        end: source.slice(0, end).replace(/[\r\n]+/gu, ' ').length,
        start: source.slice(0, start).replace(/[\r\n]+/gu, ' ').length,
      }
    }
    change('description', value)
  }
  const keyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
      return
    }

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

  const automatic = ogp?.available === true ? ogp : undefined
  const automaticTitle = automaticValue(automatic?.title)
  const automaticDescription = automaticValue(automatic?.description)
  const automaticImage = automaticValue(automatic?.image)
  const imageInvalid = values.image.length > 0 && !isHttpUrl(values.image)
  const previewProps: MdxCardLinkPreviewProps = {
    acquisition,
    editorLayout: true,
    href,
    manual,
    ogp,
  }

  return (
    <>
      <div className="mb-3 hidden sm:block">
        <MdxCardLinkPreviewView {...previewProps} />
      </div>
      <section
        aria-label="カードの内容"
        className="fixed inset-0 z-50 flex flex-col overflow-y-auto border border-border bg-background text-foreground sm:static sm:z-auto sm:overflow-visible sm:border sm:bg-muted"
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
            閉じる{' '}
            <kbd className="card-link-editor-kbd ml-1 hidden sm:inline">
              Esc
            </kbd>
          </Button>
        </header>

        <div className="flex flex-col gap-4 px-4.5 pt-4 pb-4 text-sm card-link-editor-mobile-line-height sm:gap-3 sm:px-3.5 sm:pt-3 sm:pb-3.5 sm:card-link-editor-small-text">
          <div className="sm:hidden">
            <MdxCardLinkPreviewView {...previewProps} />
          </div>

          <div className="flex flex-col gap-4 sm:grid sm:card-link-editor-fields-grid sm:items-start sm:gap-x-3 sm:gap-y-2.5">
            <div className="flex flex-col gap-1.5 sm:contents">
              <label
                className="card-link-editor-muted-text sm:card-link-editor-label-align"
                htmlFor="card-link-title"
              >
                タイトル
              </label>
              <div className="flex min-w-0 flex-col gap-1">
                <Input
                  className={`h-11 w-full rounded-none border bg-muted px-3 text-base outline-none card-link-editor-placeholder sm:h-auto sm:bg-background sm:px-2.5 sm:py-1.5 sm:card-link-editor-small-text ${values.title.length > 0 ? 'border-foreground' : 'border-border focus:border-foreground'}`}
                  id="card-link-title"
                  onChange={(event) => {
                    change('title', event.currentTarget.value)
                  }}
                  placeholder={automaticTitle}
                  ref={titleRef}
                  value={values.title}
                />
                {values.title.length > 0 && automaticTitle.length > 0 ? (
                  <div className="flex min-w-0 flex-col gap-1 text-xs card-link-editor-muted-text sm:flex-row sm:items-center sm:gap-3">
                    <span className="overflow-hidden text-ellipsis whitespace-nowrap sm:flex-1">
                      自動取得: {automaticTitle}
                    </span>
                    <button
                      className="h-11 self-start border border-border px-3.5 text-sm text-foreground sm:h-auto sm:border-0 sm:px-0 sm:text-xs sm:underline sm:underline-offset-3"
                      onClick={() => {
                        reset('title')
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
                className="card-link-editor-muted-text sm:card-link-editor-label-align"
                htmlFor="card-link-description"
              >
                説明文
              </label>
              <div className="flex min-w-0 flex-col gap-1">
                <Textarea
                  className="min-h-20 w-full resize-none rounded-none border border-border bg-muted px-3 py-2 text-base card-link-editor-mobile-line-height outline-none card-link-editor-placeholder focus:border-foreground sm:h-14 sm:min-h-14 sm:bg-background sm:px-2.5 sm:py-1.5 sm:card-link-editor-small-text"
                  id="card-link-description"
                  onChange={(event) => {
                    descriptionChange(event.currentTarget)
                  }}
                  placeholder={automaticDescription}
                  ref={descriptionRef}
                  rows={3}
                  value={values.description}
                />
                {values.description.length > 0 &&
                automaticDescription.length > 0 ? (
                  <div className="flex min-w-0 flex-col gap-1 text-xs card-link-editor-muted-text sm:flex-row sm:items-center sm:gap-3">
                    <span className="overflow-hidden text-ellipsis whitespace-nowrap sm:flex-1">
                      自動取得: {automaticDescription}
                    </span>
                    <button
                      className="h-11 self-start border border-border px-3.5 text-sm text-foreground sm:h-auto sm:border-0 sm:px-0 sm:text-xs sm:underline sm:underline-offset-3"
                      onClick={() => {
                        reset('description')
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
                className="card-link-editor-muted-text sm:card-link-editor-label-align"
                htmlFor="card-link-image"
              >
                画像 URL
              </label>
              <div className="flex min-w-0 flex-col gap-1">
                <Input
                  aria-invalid={imageInvalid}
                  className={`h-11 w-full rounded-none border bg-muted px-3 text-base outline-none card-link-editor-placeholder sm:h-auto sm:bg-background sm:px-2.5 sm:py-1.5 sm:card-link-editor-small-text ${imageInvalid ? 'border-destructive' : 'border-border focus:border-foreground'}`}
                  id="card-link-image"
                  onChange={(event) => {
                    change('image', event.currentTarget.value)
                  }}
                  placeholder={automaticImage}
                  ref={imageRef}
                  value={values.image}
                />
                {imageInvalid ? (
                  <p className="text-xs text-foreground" role="alert">
                    <span className="font-mono text-destructive">!</span>{' '}
                    http:// か https:// で始まる URL
                    を入れてください。直すまでは自動取得の画像を使います。
                  </p>
                ) : null}
                {values.image.length > 0 && automaticImage.length > 0 ? (
                  <div className="flex min-w-0 flex-col gap-1 text-xs card-link-editor-muted-text sm:flex-row sm:items-center sm:gap-3">
                    <span className="overflow-hidden text-ellipsis whitespace-nowrap sm:flex-1">
                      自動取得: {automaticImage}
                    </span>
                    <button
                      className="h-11 self-start border border-border px-3.5 text-sm text-foreground sm:h-auto sm:border-0 sm:px-0 sm:text-xs sm:underline sm:underline-offset-3"
                      onClick={() => {
                        reset('image')
                      }}
                      type="button"
                    >
                      自動取得に戻す
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          <p className="text-xs card-link-editor-muted-text">
            空欄の項目は、自動取得した内容 (灰色の文字) を使います。
            指定した内容は、公開すると同じ URL のほかのカードにも反映されます。
          </p>
        </div>
      </section>
    </>
  )
}
