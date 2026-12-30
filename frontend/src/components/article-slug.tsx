import { Input } from '@fohte/ui/input'
import { Kbd } from '@fohte/ui/kbd'
import { type KeyboardEvent, useEffect, useRef, useState } from 'react'

import { isValidArticleSlug } from '#article/export'

export type ArticleSlugProps = {
  slug?: string | undefined
  mobile?: boolean | undefined
  defaultEditing?: boolean | undefined
  onSlugChange: (slug: string | undefined) => boolean
}

const slugError = '英数字と . _ - だけを使えます。先頭は英数字にしてください。'

export function ArticleSlug({
  slug,
  mobile = false,
  defaultEditing = false,
  onSlugChange,
}: ArticleSlugProps) {
  const [editing, setEditing] = useState(defaultEditing)
  const [draft, setDraft] = useState(slug ?? '')
  const inputRef = useRef<HTMLInputElement>(null)
  const closeAfterSave = useRef(false)
  const draftChanged = useRef(false)
  const invalid = draft !== '' && !isValidArticleSlug(draft)

  useEffect(() => {
    if (editing) inputRef.current?.focus()
  }, [editing])

  const close = () => {
    closeAfterSave.current = true
    setEditing(false)
  }

  const save = () => {
    if (closeAfterSave.current) return
    if (!draftChanged.current && draft !== (slug ?? '')) {
      close()
      return
    }
    if (invalid) return
    const nextSlug = draft === '' ? undefined : draft
    if (nextSlug === slug || onSlugChange(nextSlug)) close()
  }

  const startEditing = () => {
    const currentSlug = slug ?? ''
    setDraft(currentSlug)
    draftChanged.current = false
    closeAfterSave.current = false
    setEditing(true)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Escape belongs to slug editing, not the surrounding title suggestion.
    event.stopPropagation()
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- Safari can report the composition-ending Enter with isComposing false; keyCode 229 identifies it.
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter') {
      event.preventDefault()
      save()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      close()
    }
  }

  if (editing) {
    return (
      <div
        className={
          mobile
            ? 'flex flex-col gap-1.5 py-3.5 font-mono text-xs text-muted-foreground-strong'
            : 'editor-slug-text mt-2 font-mono text-muted-foreground-strong'
        }
      >
        <label
          className={
            mobile
              ? 'flex flex-col gap-1.5'
              : 'flex min-h-7 items-center gap-2.5 pl-11'
          }
        >
          <span>slug</span>
          <Input
            aria-invalid={invalid}
            aria-label="slug"
            className={`bg-card text-foreground ${mobile ? `h-11 w-full border px-3 text-base ${invalid ? 'border-destructive' : 'border-foreground'}` : `editor-slug-text h-7 w-auto min-w-65 border px-2 ${invalid ? 'border-destructive' : 'border-foreground'}`}`}
            onBlur={save}
            onChange={(event) => {
              draftChanged.current = true
              setDraft(event.currentTarget.value)
            }}
            onKeyDown={handleKeyDown}
            ref={inputRef}
            value={draft}
          />
          {!mobile ? (
            <span className="editor-slug-hint-text flex items-center gap-1.5 text-muted-foreground-strong">
              <Kbd>⏎</Kbd> 決定 <Kbd>Esc</Kbd> 取り消し
            </span>
          ) : null}
        </label>
        {invalid ? (
          <p
            className={`text-xs leading-relaxed text-foreground ${mobile ? 'mt-0' : 'pt-1 pl-22'}`}
            role="alert"
          >
            <span className="font-mono text-destructive">!</span> {slugError}
          </p>
        ) : null}
      </div>
    )
  }

  const displayValue = slug ?? '未設定'
  const unset = slug === undefined

  return mobile ? (
    <button
      aria-label="slug を変更"
      className="editor-slug-text flex h-11 items-center gap-2.5 self-start font-mono text-muted-foreground-strong"
      onClick={startEditing}
      type="button"
    >
      <span>slug</span>
      <span
        className={
          unset
            ? 'text-muted-foreground-strong underline underline-offset-4'
            : 'text-foreground'
        }
      >
        {displayValue}
      </span>
    </button>
  ) : (
    <div className="editor-slug-text mt-2 flex min-h-7 items-center gap-2.5 pl-11 font-mono text-muted-foreground-strong">
      <span>slug</span>
      <button
        aria-label="slug を変更"
        className={`cursor-pointer ${unset ? 'text-muted-foreground-strong underline underline-offset-4' : 'text-foreground'}`}
        onClick={startEditing}
        type="button"
      >
        {displayValue}
      </button>
    </div>
  )
}
