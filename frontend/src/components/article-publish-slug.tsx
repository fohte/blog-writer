import { Input } from '@fohte/ui/input'
import { Kbd } from '@fohte/ui/kbd'
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'

import { getArticleExportTargetState } from '#article/export'

export type ArticlePublishSlugProps = {
  slug: string
  pathTemplate: string
  frontmatter: string
  defaultEditing?: boolean | undefined
  disabled?: boolean | undefined
  onEditingChange?: ((editing: boolean) => void) | undefined
  onSlugChange: (slug: string) => boolean
}

const slugErrorMessages = {
  unset: 'slug が未設定です。決めると PR を作れます。',
  invalid: '英数字と . _ - だけを使えます。先頭は英数字にしてください。',
} as const

function isCompositionKey(event: KeyboardEvent<HTMLInputElement>) {
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- Safari can report a composition-ending key with isComposing false; only keyCode 229 identifies it.
  return event.nativeEvent.isComposing || event.keyCode === 229
}

export function ArticlePublishSlug({
  slug,
  pathTemplate,
  frontmatter,
  defaultEditing = false,
  disabled = false,
  onEditingChange,
  onSlugChange,
}: ArticlePublishSlugProps) {
  const [editing, setEditing] = useState(defaultEditing)
  const [draft, setDraft] = useState(slug)
  const [focused, setFocused] = useState(false)
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const focusAfterOpen = useRef(false)
  const previousSlug = useRef(slug)
  const savedIssue = getArticleExportTargetState(
    pathTemplate,
    slug,
    frontmatter,
  ).slugIssue
  const draftIssue = getArticleExportTargetState(
    pathTemplate,
    draft,
    frontmatter,
  ).slugIssue
  const shownIssue = editing ? draftIssue : savedIssue
  const invalid = shownIssue === 'invalid'

  useEffect(() => {
    if (focusAfterOpen.current && editing) {
      focusAfterOpen.current = false
      inputRef.current?.focus()
    }
  }, [editing])

  useEffect(() => {
    const slugChanged = previousSlug.current !== slug
    if (slugChanged && draft === previousSlug.current) setDraft(slug)
    if (slugChanged && slug === '' && !editing) {
      setEditing(true)
      onEditingChange?.(true)
    }
    previousSlug.current = slug
  }, [draft, editing, onEditingChange, slug])

  const close = () => {
    setFocused(false)
    setEditing(false)
    onEditingChange?.(false)
  }

  const save = () => {
    if (invalid) return
    if (draft === '') {
      if (slug !== '') onSlugChange('')
      return
    }
    if (draft !== slug && !onSlugChange(draft)) return
    close()
  }

  const startEditing = () => {
    if (disabled) return
    focusAfterOpen.current = true
    setDraft(slug)
    setEditing(true)
    onEditingChange?.(true)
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

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-xs font-bold text-muted-foreground-strong">
        slug
      </span>
      {editing ? (
        <>
          <Input
            aria-describedby={
              shownIssue === undefined ? undefined : `${inputId}-error`
            }
            aria-invalid={invalid}
            aria-label="slug"
            autoCapitalize="none"
            autoComplete="off"
            autoCorrect="off"
            className="h-9 w-full min-w-0 border bg-card px-2 font-mono text-foreground focus-visible:ring-0"
            disabled={disabled}
            id={inputId}
            onBlur={() => {
              setFocused(false)
              save()
            }}
            onChange={(event) => {
              setDraft(event.currentTarget.value)
            }}
            onFocus={() => {
              setFocused(true)
            }}
            onKeyDown={handleKeyDown}
            ref={inputRef}
            spellCheck={false}
            style={{
              borderColor: invalid
                ? '#ef4444'
                : focused
                  ? '#fafafa'
                  : '#2a2a2a',
              boxShadow: 'none',
              fontSize: 13,
            }}
            value={draft}
          />
          {shownIssue === undefined ? (
            <span
              className="hidden items-center gap-1.5 font-mono text-muted-foreground-strong md:flex"
              style={{ fontSize: 11 }}
            >
              <Kbd>⏎</Kbd> 決定 <Kbd>Esc</Kbd> 取り消し
            </span>
          ) : (
            <p
              className="text-xs leading-relaxed text-foreground"
              id={`${inputId}-error`}
              role="alert"
            >
              <span className="font-mono text-destructive">!</span>{' '}
              {slugErrorMessages[shownIssue]}
            </p>
          )}
        </>
      ) : (
        <>
          <div className="flex min-h-9 items-center gap-4 font-mono text-sm">
            <span
              className={
                slug === '' ? 'text-muted-foreground-strong' : 'text-foreground'
              }
            >
              {slug === '' ? '未設定' : slug}
            </span>
            <button
              aria-label="slug を変更"
              className="cursor-pointer text-xs text-muted-foreground-strong underline underline-offset-4 disabled:cursor-not-allowed"
              disabled={disabled}
              onClick={startEditing}
              type="button"
            >
              変更
            </button>
          </div>
          {shownIssue === undefined ? null : (
            <p className="text-xs leading-relaxed text-foreground" role="alert">
              <span className="font-mono text-destructive">!</span>{' '}
              {slugErrorMessages[shownIssue]}
            </p>
          )}
        </>
      )}
    </div>
  )
}
