import { Input } from '@fohte/ui/input'
import { Kbd } from '@fohte/ui/kbd'
import {
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react'

import { getArticleExportTargetState } from '#article/export'

export type ArticlePublishSlugProps = {
  slug: string
  pathTemplate: string
  frontmatter: string
  editing: boolean
  published?: boolean | undefined
  disabled?: boolean | undefined
  onEditingChange: (editing: boolean) => void
  onSlugChange: (slug: string | undefined) => boolean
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
  editing,
  published = false,
  disabled = false,
  onEditingChange,
  onSlugChange,
}: ArticlePublishSlugProps) {
  const [draft, setDraft] = useState(slug)
  const [focused, setFocused] = useState(false)
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const focusAfterOpen = useRef(false)
  const previousSlug = useRef(slug)
  const draftAtStart = useRef(slug)
  const syncDraftToSlug = useCallback((nextSlug: string) => {
    setDraft(nextSlug)
    draftAtStart.current = nextSlug
  }, [])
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
  const showEditor = editing || slug === ''
  const shownIssue = showEditor ? draftIssue : savedIssue
  const invalid = shownIssue === 'invalid'

  useEffect(() => {
    if (focusAfterOpen.current && editing) {
      focusAfterOpen.current = false
      inputRef.current?.focus()
    }
  }, [editing])

  useEffect(() => {
    const slugChanged = previousSlug.current !== slug
    const draftUntouched = draft === previousSlug.current
    if (slugChanged && (!editing || draftUntouched)) {
      syncDraftToSlug(slug)
    }
    if (slugChanged && slug === '' && !editing) {
      onEditingChange(true)
    }
    if (slugChanged && slug !== '' && editing && !focused && draftUntouched) {
      setFocused(false)
      onEditingChange(false)
    }
    previousSlug.current = slug
  }, [draft, editing, focused, onEditingChange, slug, syncDraftToSlug])

  const close = (nextSlug: string = slug) => {
    syncDraftToSlug(nextSlug)
    setFocused(false)
    onEditingChange(false)
  }

  const save = () => {
    if (invalid) return
    if (draft === draftAtStart.current && draft !== slug) {
      syncDraftToSlug(slug)
      if (slug !== '') close(slug)
      return
    }
    if (draft === '') {
      if (slug !== '') {
        if (!onSlugChange(undefined)) return
        syncDraftToSlug('')
      }
      return
    }
    if (draft === slug) {
      close(slug)
      return
    }
    if (!onSlugChange(draft)) return
    close(draft)
  }

  const startEditing = () => {
    if (disabled) return
    focusAfterOpen.current = true
    syncDraftToSlug(slug)
    onEditingChange(true)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      if (isCompositionKey(event)) return
      event.preventDefault()
      if (slug === '') {
        syncDraftToSlug('')
      } else {
        close(slug)
      }
      return
    }
    if (isCompositionKey(event)) return
    if (event.key === 'Enter') {
      event.preventDefault()
      save()
    }
  }

  return (
    <div className="col-span-2 grid min-w-0 grid-cols-subgrid gap-x-4 gap-y-1.5">
      <span className="pt-1 text-xs text-muted-foreground-strong">slug</span>
      <div className="min-w-0">
        {published ? (
          <div className="flex min-h-7 items-center gap-3 font-mono text-xs">
            <span className="min-w-0 wrap-anywhere text-foreground">
              {slug}
            </span>
            <span className="shrink-0 whitespace-nowrap text-muted-foreground-strong">
              公開済みのため変えられません
            </span>
          </div>
        ) : showEditor ? (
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
              className="md:publish-slug-input h-9 w-full min-w-0 border bg-card px-2.5 font-mono text-base text-foreground focus-visible:ring-0 md:text-sm"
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
            <div className="flex min-h-7 items-center gap-3 font-mono text-xs">
              <span className="min-w-0 wrap-anywhere text-foreground">
                {slug}
              </span>
              <button
                aria-label="slug を変更"
                className="shrink-0 cursor-pointer whitespace-nowrap text-xs text-muted-foreground-strong underline underline-offset-4 disabled:cursor-not-allowed"
                disabled={disabled}
                onClick={startEditing}
                type="button"
              >
                変更
              </button>
            </div>
            {shownIssue === undefined ? null : (
              <p
                className="text-xs leading-relaxed text-foreground"
                role="alert"
              >
                <span className="font-mono text-destructive">!</span>{' '}
                {slugErrorMessages[shownIssue]}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  )
}
