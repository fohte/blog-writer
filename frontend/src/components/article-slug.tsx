import { Input } from '@fohte/ui/input'
import { Kbd } from '@fohte/ui/kbd'
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'

import { isValidArticleSlug } from '#article/export'

export type ArticleSlugProps = {
  slug?: string | undefined
  mobile?: boolean | undefined
  defaultEditing?: boolean | undefined
  onSlugChange: (slug: string | undefined) => boolean
}

const slugError = '英数字と . _ - だけを使えます。先頭は英数字にしてください。'

function isCompositionKey(event: KeyboardEvent<HTMLInputElement>) {
  // Safari can report a composition-ending key with isComposing false; keyCode 229 still identifies it.
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- Safari reports keyCode 229 for some composition-ending keys.
  return event.nativeEvent.isComposing || event.keyCode === 229
}

export function ArticleSlug({
  slug,
  mobile = false,
  defaultEditing = false,
  onSlugChange,
}: ArticleSlugProps) {
  const [editing, setEditing] = useState(defaultEditing)
  const [draft, setDraft] = useState(slug ?? '')
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const closeAfterSave = useRef(false)
  const draftAtStart = useRef(slug ?? '')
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
    if (draft === draftAtStart.current && draft !== (slug ?? '')) {
      close()
      return
    }
    if (invalid) return
    const nextSlug = draft === '' ? undefined : draft
    if (nextSlug === slug || onSlugChange(nextSlug)) close()
  }

  const startEditing = () => {
    const currentSlug = slug ?? ''
    draftAtStart.current = currentSlug
    setDraft(currentSlug)
    closeAfterSave.current = false
    setEditing(true)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      if (isCompositionKey(event)) return
      event.preventDefault()
      close()
      return
    }
    if (isCompositionKey(event)) return
    if (event.key === 'Enter') {
      event.preventDefault()
      save()
    }
  }

  if (editing) {
    return (
      <div
        className={
          mobile
            ? 'flex flex-col gap-1.5 py-3.5 font-mono text-xs text-muted-foreground-strong'
            : 'editor-slug-edit-grid editor-slug-text mt-2 grid min-h-7 gap-x-2.5 font-mono text-muted-foreground-strong'
        }
      >
        <label className={mobile ? undefined : 'self-center'} htmlFor={inputId}>
          slug
        </label>
        <Input
          aria-invalid={invalid}
          aria-label="slug"
          autoCapitalize="none"
          autoCorrect="off"
          className={`border-foreground bg-card text-foreground focus-visible:border-foreground focus-visible:ring-0 aria-invalid:border-destructive aria-invalid:ring-0 dark:aria-invalid:border-destructive dark:aria-invalid:ring-0 ${mobile ? 'h-11 w-full border px-3 text-base' : 'h-7 w-auto min-w-65 border px-2'}`}
          id={inputId}
          onBlur={save}
          onChange={(event) => {
            setDraft(event.currentTarget.value)
          }}
          onKeyDown={handleKeyDown}
          ref={inputRef}
          spellCheck={false}
          style={{ boxShadow: 'none', fontSize: mobile ? undefined : 13 }}
          value={draft}
        />
        {!mobile && !invalid ? (
          <span className="editor-slug-hint-text flex items-center gap-1.5 text-muted-foreground-strong">
            <Kbd>⏎</Kbd> 決定 <Kbd>Esc</Kbd> 取り消し
          </span>
        ) : null}
        {invalid ? (
          <p
            className={`text-xs leading-relaxed text-foreground ${mobile ? '' : 'col-start-2 col-end-4 pt-1'}`}
            role="alert"
          >
            <span className="font-mono text-destructive">!</span> {slugError}
          </p>
        ) : null}
      </div>
    )
  }

  const unset = slug === undefined || slug === ''
  const displayValue = unset ? '未設定' : slug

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
    <div className="editor-slug-text mt-2 flex min-h-7 items-center gap-2.5 font-mono text-muted-foreground-strong">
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
