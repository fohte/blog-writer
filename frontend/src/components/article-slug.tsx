import { Input } from '@fohte/ui/input'
import { Kbd } from '@fohte/ui/kbd'
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react'

import { isValidArticleSlug } from '#article/export'
import type { ArticleMetadataProposalView } from '#components/article-proposal-types'
import { SuggestionActionBar } from '#components/suggestion-action-bar'
import { SuggestionDiff } from '#components/suggestion-diff'
import { nextSuggestionKeys } from '#editor/suggestion-layer-navigation'

export type ArticleSlugProps = {
  slug?: string | undefined
  mobile?: boolean | undefined
  defaultEditing?: boolean | undefined
  proposal?: ArticleMetadataProposalView | undefined
  markerProposal?: ArticleMetadataProposalView | undefined
  onNextSuggestion?: (() => boolean) | undefined
  onSlugChange: (slug: string | undefined) => boolean
}

const slugError = '英数字と . _ - だけを使えます。先頭は英数字にしてください。'

function isCompositionKey(event: KeyboardEvent<HTMLInputElement>) {
  // Safari can report a composition-ending key with isComposing false; keyCode 229 still identifies it.
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- Safari reports keyCode 229 for some composition-ending keys.
  return event.nativeEvent.isComposing || event.keyCode === 229
}

function isNextSuggestionKey(event: KeyboardEvent<HTMLElement>) {
  return (
    event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    nextSuggestionKeys.includes(event.key)
  )
}

export function ArticleSlug({
  slug,
  mobile = false,
  defaultEditing = false,
  proposal,
  markerProposal,
  onNextSuggestion,
  onSlugChange,
}: ArticleSlugProps) {
  const [editing, setEditing] = useState(defaultEditing)
  const [draft, setDraft] = useState(slug ?? '')
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const diffRef = useRef<HTMLDivElement>(null)
  const closeAfterSave = useRef(false)
  const draftAtStart = useRef(slug ?? '')
  const invalid = draft !== '' && !isValidArticleSlug(draft)
  const slugProposal = proposal?.slug
  const open = proposal?.open === true && slugProposal !== undefined
  const paired = proposal?.title !== undefined
  const hasStandaloneProposal = markerProposal !== undefined

  useEffect(() => {
    if (open && !paired) diffRef.current?.focus()
    if (editing) inputRef.current?.focus()
  }, [editing, open, paired])

  useEffect(() => {
    if (!open || !editing) return
    closeAfterSave.current = true
    if (draft !== draftAtStart.current && !invalid && draft !== (slug ?? ''))
      onSlugChange(draft === '' ? undefined : draft)
    setEditing(false)
  }, [draft, editing, invalid, onSlugChange, open, slug])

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

  const saveBeforeOpening = () => {
    if (!editing || closeAfterSave.current) return
    closeAfterSave.current = true
    if (draft !== draftAtStart.current && !invalid && draft !== (slug ?? ''))
      onSlugChange(draft === '' ? undefined : draft)
    setEditing(false)
  }

  const openProposal = () => {
    saveBeforeOpening()
    if (markerProposal) markerProposal.onOpen()
    else proposal?.onOpen()
  }

  const startEditing = () => {
    const currentSlug = slug ?? ''
    draftAtStart.current = currentSlug
    setDraft(currentSlug)
    closeAfterSave.current = false
    setEditing(true)
  }

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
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
    } else if (
      hasStandaloneProposal &&
      event.key === 'Tab' &&
      !event.shiftKey &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      event.preventDefault()
      openProposal()
    } else if (proposal && isNextSuggestionKey(event)) {
      if (onNextSuggestion?.() === true) event.preventDefault()
    }
  }

  if (editing && !open) {
    return (
      <div
        className={
          mobile
            ? 'flex flex-col gap-1.5 py-3.5 font-mono text-xs text-muted-foreground-strong'
            : `editor-slug-edit-grid editor-slug-text relative mt-2 grid min-h-7 gap-x-2.5 font-mono text-muted-foreground-strong ${hasStandaloneProposal ? 'pl-11' : ''}`
        }
      >
        {hasStandaloneProposal && !mobile ? (
          <button
            aria-label="slug の提案を開く"
            className="absolute left-0 top-0.5 cursor-pointer border border-tint-green-foreground px-0.5 font-mono text-xs leading-4 whitespace-nowrap text-tint-green-foreground"
            onClick={openProposal}
            type="button"
          >
            提案
          </button>
        ) : null}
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
          onKeyDown={handleInputKeyDown}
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

  if (open) {
    const stale = proposal.staleOriginals !== undefined
    const standalone = !paired
    const showSlugDiff = !paired || proposal.selection?.slug !== false
    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
      if (paired) return
      if (event.key === 'Escape') proposal.onReject()
      else if (isNextSuggestionKey(event) && proposal.navigation)
        proposal.navigation.onNext()
      else if (
        event.key === 'Tab' &&
        !event.shiftKey &&
        !stale &&
        proposal.tabAcceptEnabled !== false &&
        proposal.acceptDisabled !== true &&
        event.target === diffRef.current
      )
        proposal.onAccept()
      else return
      event.preventDefault()
    }
    const unset = slug === undefined || slug === ''

    return (
      <div onKeyDown={handleKeyDown}>
        <div
          className={`editor-slug-text relative flex gap-2.5 font-mono text-xs leading-relaxed text-muted-foreground-strong ${mobile ? '' : `mt-2 pl-11 ${standalone ? 'min-h-7 items-center' : ''}`}`}
        >
          {standalone && proposal.presentation === 'inline' ? (
            <span className="absolute top-0.5 left-0 bg-tint-green-foreground px-1 font-mono text-xs leading-5 whitespace-nowrap text-background">
              提案
            </span>
          ) : null}
          <span>slug</span>
          <div
            aria-label={showSlugDiff ? 'slug の提案' : 'slug'}
            className="min-w-0 wrap-anywhere text-foreground"
            data-proposal-diff="true"
            ref={diffRef}
            role="group"
            tabIndex={-1}
          >
            {showSlugDiff ? (
              <SuggestionDiff
                original={unset ? '' : slug}
                replacement={slugProposal.replacement}
              />
            ) : unset ? (
              '未設定'
            ) : (
              slug
            )}
          </div>
        </div>
        {standalone ? (
          <SuggestionActionBar
            acceptDisabled={proposal.acceptDisabled}
            acceptLabel={proposal.acceptLabel}
            navigation={proposal.navigation}
            note={proposal.note}
            onAccept={proposal.onAccept}
            onReject={proposal.onReject}
            presentation={proposal.presentation}
            staleOriginals={proposal.staleOriginals}
            tabAcceptEnabled={proposal.tabAcceptEnabled}
            target={proposal.target}
          />
        ) : null}
      </div>
    )
  }

  const unset = slug === undefined || slug === ''
  const displayValue = unset ? '未設定' : slug
  const hasDottedSuggestion = slugProposal !== undefined && !unset
  const desktopMarker = hasStandaloneProposal && !mobile
  const value = (
    <button
      aria-label="slug を変更"
      className={`cursor-pointer ${mobile ? 'h-11 min-w-0 flex-1 text-left' : ''} ${unset ? 'text-muted-foreground-strong underline underline-offset-4' : `text-foreground ${hasDottedSuggestion ? 'underline decoration-tint-green-foreground decoration-dotted decoration-2 underline-offset-5' : ''}`}`}
      onClick={startEditing}
      onKeyDown={(event) => {
        if (
          hasStandaloneProposal &&
          event.key === 'Tab' &&
          !event.shiftKey &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey
        ) {
          event.preventDefault()
          openProposal()
        } else if (proposal && isNextSuggestionKey(event)) {
          if (onNextSuggestion?.() === true) event.preventDefault()
        }
      }}
      type="button"
    >
      {displayValue}
    </button>
  )

  return mobile ? (
    <div className="editor-slug-text flex h-11 items-center gap-2.5 font-mono text-muted-foreground-strong">
      <span>slug</span>
      {value}
      {hasStandaloneProposal ? (
        <button
          aria-label="slug の提案を開く"
          className="flex h-11 min-w-11 shrink-0 items-center justify-end font-mono text-xs"
          onClick={openProposal}
          type="button"
        >
          <span className="border border-tint-green-foreground px-0.5 leading-4 text-tint-green-foreground">
            提案
          </span>
        </button>
      ) : null}
    </div>
  ) : (
    <div
      className={`editor-slug-text relative mt-2 flex min-h-7 items-center gap-2.5 font-mono text-muted-foreground-strong ${desktopMarker ? 'pl-11' : ''}`}
    >
      {desktopMarker ? (
        <button
          aria-label="slug の提案を開く"
          className="absolute top-0.5 left-0 cursor-pointer border border-tint-green-foreground px-0.5 font-mono text-xs leading-4 whitespace-nowrap text-tint-green-foreground"
          onClick={openProposal}
          type="button"
        >
          提案
        </button>
      ) : null}
      <span>slug</span>
      {value}
    </div>
  )
}
