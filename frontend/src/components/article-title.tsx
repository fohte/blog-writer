import { type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react'

import { SuggestionActionBar } from '#components/suggestion-action-bar'
import { SuggestionDiff } from '#components/suggestion-diff'
import { nextSuggestionKeys } from '#editor/suggestion-layer-navigation'

export type ArticleTitleProposal = {
  id: string
  /** The title at the time of the suggestion. */
  original: string
  replacement: string
  note: string
  open: boolean
  /** `sheet` is the touch layout for phones. */
  presentation: 'inline' | 'sheet'
  /** Left out when this is the only suggestion in the article. */
  navigation?:
    | {
        current: number
        total: number
        onNext: () => void
        onPrevious: () => void
      }
    | undefined
  onOpen: () => void
  onAccept: () => void
  onReject: () => void
}

export type ArticleTitleProps = {
  title: string
  belowTitle?: ReactNode | undefined
  proposal?: ArticleTitleProposal | undefined
  onTitleChange: (title: string) => void
  /** Moves on from the title field. Returns false when there is no suggestion to move to. */
  onNextSuggestion?: (() => boolean) | undefined
}

const markerPosition = {
  inline: 'right-full top-1/2 mr-0.5 -translate-y-1/2',
  // Above the field rather than in the flow, so a suggestion arriving does not move the line being typed.
  sheet: 'bottom-full left-0',
}

// Matches the keys bound in the editor, since `code` names another physical key on a JIS keyboard.
// shortcut: no fallback to the physical key as CodeMirror has for non-Latin layouts on Windows and Linux; add it if such a layout is used.
function isNextSuggestionKey(event: KeyboardEvent) {
  return (
    event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    nextSuggestionKeys.includes(event.key)
  )
}

export function ArticleTitle({
  title,
  belowTitle,
  proposal,
  onTitleChange,
  onNextSuggestion,
}: ArticleTitleProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const diffRef = useRef<HTMLDivElement>(null)
  const openId = proposal?.open === true ? proposal.id : undefined
  const openPresentation =
    proposal?.open === true ? proposal.presentation : undefined
  const previousPresentation = useRef<typeof openPresentation>(undefined)

  useEffect(() => {
    if (openId !== undefined) diffRef.current?.focus()
    // Closing unmounts whatever had focus, unless the writer already moved somewhere else.
    // Focusing the field on a phone would raise the soft keyboard.
    else if (
      previousPresentation.current === 'inline' &&
      document.activeElement === document.body
    )
      inputRef.current?.focus()
    previousPresentation.current = openPresentation
  }, [openId, openPresentation])

  if (proposal?.open === true) {
    const { original, replacement, note, presentation, navigation } = proposal
    const stale = title !== original
    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Escape') proposal.onReject()
      else if (isNextSuggestionKey(event) && navigation) navigation.onNext()
      // Tab on a button of the bar moves the focus as usual, and a rewritten
      // title is only replaced by pressing the button.
      else if (
        event.key === 'Tab' &&
        !event.shiftKey &&
        !stale &&
        event.target === diffRef.current
      )
        proposal.onAccept()
      else return
      event.preventDefault()
    }

    return (
      <div onKeyDown={handleKeyDown}>
        <div className="relative">
          {presentation === 'inline' ? (
            <span
              aria-hidden="true"
              className="absolute top-1/2 right-full mr-0.5 -translate-y-1/2 bg-tint-green-foreground px-1 font-mono text-xs leading-5 whitespace-nowrap text-background"
            >
              提案
            </span>
          ) : null}
          <div
            aria-label="タイトルの提案"
            className="text-3xl leading-snug font-bold break-words outline-1 outline-offset-8 outline-border outline-solid"
            ref={diffRef}
            role="group"
            tabIndex={-1}
          >
            <SuggestionDiff original={title} replacement={replacement} />
          </div>
        </div>
        {belowTitle !== undefined && belowTitle !== null ? (
          <div className={presentation === 'sheet' ? 'mt-7' : undefined}>
            {belowTitle}
          </div>
        ) : null}
        <SuggestionActionBar
          navigation={navigation}
          note={note}
          onAccept={proposal.onAccept}
          onReject={proposal.onReject}
          presentation={presentation}
          staleOriginal={stale ? original : undefined}
          target={
            original === '' && title === ''
              ? 'タイトルを付ける (新規)'
              : 'タイトルを置き換え'
          }
        />
      </div>
    )
  }

  return (
    <div>
      <div className="relative">
        {proposal ? (
          <button
            aria-label="タイトルの提案を開く"
            className={`absolute cursor-pointer border border-tint-green-foreground px-0.5 font-mono text-xs leading-4 whitespace-nowrap text-tint-green-foreground ${markerPosition[proposal.presentation]}`}
            onClick={proposal.onOpen}
            type="button"
          >
            提案
          </button>
        ) : null}
        <input
          aria-label="タイトル"
          className={`w-full bg-transparent text-3xl leading-snug font-bold outline-none placeholder:text-muted-foreground ${proposal && title !== '' ? 'underline decoration-tint-green-foreground decoration-dotted decoration-2 underline-offset-8' : ''}`}
          onChange={(event) => {
            onTitleChange(event.currentTarget.value)
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (isNextSuggestionKey(event)) {
              if (onNextSuggestion?.() !== true) return
            } else if (
              proposal &&
              event.key === 'Tab' &&
              !event.shiftKey &&
              !event.altKey &&
              !event.ctrlKey &&
              !event.metaKey
            ) {
              proposal.onOpen()
            } else return
            event.preventDefault()
          }}
          placeholder="タイトル"
          ref={inputRef}
          value={title}
        />
      </div>
      {belowTitle !== undefined && belowTitle !== null ? (
        <div>{belowTitle}</div>
      ) : null}
    </div>
  )
}
