import { type KeyboardEvent, useEffect, useRef } from 'react'

import { SuggestionActionBar } from '#components/suggestion-action-bar'
import { SuggestionDiff } from '#components/suggestion-diff'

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
  proposal?: ArticleTitleProposal | undefined
  onTitleChange: (title: string) => void
}

const markerPosition = {
  inline: 'right-full top-1/2 mr-0.5 -translate-y-1/2',
  // Above the field rather than in the flow, so a suggestion arriving does not move the line being typed.
  sheet: 'bottom-full left-0',
}

export function ArticleTitle({
  title,
  proposal,
  onTitleChange,
}: ArticleTitleProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const diffRef = useRef<HTMLDivElement>(null)
  const openId = proposal?.open === true ? proposal.id : undefined
  const previousOpenId = useRef<string>(undefined)

  useEffect(() => {
    if (openId !== undefined) diffRef.current?.focus()
    // Closing unmounts whatever had focus, unless the writer already moved somewhere else.
    else if (
      previousOpenId.current !== undefined &&
      document.activeElement === document.body
    )
      inputRef.current?.focus()
    previousOpenId.current = openId
  }, [openId])

  if (proposal?.open === true) {
    const { original, replacement, note, presentation, navigation } = proposal
    const stale = title !== original
    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.target !== event.currentTarget) return
      if (event.key === 'Escape') proposal.onReject()
      // A rewritten title is only replaced by pressing the button.
      else if (event.key === 'Tab' && !event.shiftKey && !stale)
        proposal.onAccept()
      // macOS reports the character Option+] types as the key.
      else if (event.altKey && event.code === 'BracketRight' && navigation)
        navigation.onNext()
      else return
      event.preventDefault()
    }

    return (
      <div>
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
            onKeyDown={handleKeyDown}
            ref={diffRef}
            role="group"
            tabIndex={-1}
          >
            <SuggestionDiff original={title} replacement={replacement} />
          </div>
        </div>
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
          if (
            !proposal ||
            event.key !== 'Tab' ||
            event.shiftKey ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.nativeEvent.isComposing
          )
            return
          event.preventDefault()
          proposal.onOpen()
        }}
        placeholder="タイトル"
        ref={inputRef}
        value={title}
      />
    </div>
  )
}
