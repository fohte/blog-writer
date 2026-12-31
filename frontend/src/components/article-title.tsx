import { type KeyboardEvent, type ReactNode, useEffect, useRef } from 'react'

import type { ArticleMetadataProposalView } from '#components/article-proposal-types'
import { SuggestionActionBar } from '#components/suggestion-action-bar'
import { SuggestionDiff } from '#components/suggestion-diff'
import { isNextSuggestionKey } from '#editor/suggestion-layer-navigation'

export type ArticleTitleProps = {
  title: string
  mobile?: boolean | undefined
  belowTitle?: ReactNode | undefined
  proposal?: ArticleMetadataProposalView | undefined
  onTitleChange: (title: string) => void
  /** Moves on from the title field. Returns false when there is no suggestion to move to. */
  onNextSuggestion?: (() => boolean) | undefined
}

const markerPosition = {
  inline: 'right-full top-1/2 mr-0.5 -translate-y-1/2',
  // Above the field rather than in the flow, so a suggestion arriving does not move the line being typed.
  sheet: 'bottom-full left-0',
}

export function ArticleTitle({
  title,
  mobile = false,
  belowTitle,
  proposal,
  onTitleChange,
  onNextSuggestion,
}: ArticleTitleProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const diffRef = useRef<HTMLDivElement>(null)
  const titleProposal = proposal?.title
  const openId =
    proposal?.open === true && titleProposal !== undefined
      ? proposal.id
      : undefined
  const openPresentation =
    proposal?.open === true ? proposal.presentation : undefined
  const previousPresentation = useRef<typeof openPresentation>(undefined)
  const handleTitleKeyDown = (
    event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    // Safari can report a composition-ending key with isComposing false; keyCode 229 still identifies it.
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- Safari reports keyCode 229 for some composition-ending keys.
    if (event.nativeEvent.isComposing || (mobile && event.keyCode === 229))
      return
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
    } else if (mobile && event.key === 'Enter') {
      event.preventDefault()
      return
    } else return
    event.preventDefault()
  }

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

  if (proposal?.open === true && titleProposal !== undefined) {
    const { replacement } = titleProposal
    const { note, presentation, navigation } = proposal
    const showTitleDiff = proposal.selection?.title !== false
    const stale =
      proposal.staleOriginal !== undefined ||
      (proposal.staleOriginals !== undefined &&
        Object.keys(proposal.staleOriginals).length > 0)
    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
      if (event.key === 'Escape') proposal.onReject()
      else if (isNextSuggestionKey(event) && navigation) navigation.onNext()
      // Tab on a button of the bar moves the focus as usual, and a rewritten
      // title is only replaced by pressing the button.
      else if (
        event.key === 'Tab' &&
        !event.shiftKey &&
        proposal.tabAcceptEnabled !== false &&
        proposal.acceptDisabled !== true &&
        ((!proposal.selection && !stale && event.target === diffRef.current) ||
          (proposal.selection !== undefined &&
            !stale &&
            event.target instanceof HTMLElement &&
            event.target.dataset['proposalDiff'] === 'true'))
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
            aria-label={showTitleDiff ? 'タイトルの提案' : 'タイトル'}
            className={`${mobile ? 'article-title-phone-type' : 'text-3xl leading-snug'} font-bold break-words outline-1 outline-offset-8 outline-border outline-solid`}
            data-proposal-diff="true"
            ref={diffRef}
            role="group"
            tabIndex={-1}
          >
            {showTitleDiff ? (
              <SuggestionDiff original={title} replacement={replacement} />
            ) : (
              title
            )}
          </div>
        </div>
        {belowTitle !== undefined && belowTitle !== null ? (
          <div
            className={
              presentation === 'sheet'
                ? mobile
                  ? 'article-title-phone-gap'
                  : 'mt-7'
                : undefined
            }
          >
            {belowTitle}
          </div>
        ) : null}
        <SuggestionActionBar
          acceptDisabled={proposal.acceptDisabled}
          acceptLabel={proposal.acceptLabel}
          navigation={navigation}
          note={note}
          onAccept={proposal.onAccept}
          onReject={proposal.onReject}
          onSelectionPointerDown={() =>
            diffRef.current?.focus({ preventScroll: true })
          }
          presentation={presentation}
          selection={proposal.selection}
          staleOriginal={proposal.staleOriginal}
          staleOriginals={proposal.staleOriginals}
          tabAcceptEnabled={proposal.tabAcceptEnabled}
          target={proposal.target}
        />
      </div>
    )
  }

  return (
    <div>
      <div className="relative">
        {proposal ? (
          <button
            aria-label={
              proposal.slug === undefined
                ? 'タイトルの提案を開く'
                : 'タイトルと slug の提案を開く'
            }
            className={`absolute cursor-pointer border border-tint-green-foreground px-0.5 font-mono text-xs leading-4 whitespace-nowrap text-tint-green-foreground ${markerPosition[proposal.presentation]}`}
            onClick={proposal.onOpen}
            type="button"
          >
            提案
          </button>
        ) : null}
        {mobile ? (
          <textarea
            aria-label="タイトル"
            className={`article-title-phone article-title-phone-type w-full resize-none overflow-hidden bg-transparent font-bold outline-none placeholder:text-muted-foreground ${proposal && title !== '' ? 'underline decoration-tint-green-foreground decoration-dotted decoration-2 underline-offset-8' : ''}`}
            onChange={(event) => {
              onTitleChange(event.currentTarget.value.replace(/[\r\n]/gu, ''))
            }}
            onKeyDown={handleTitleKeyDown}
            placeholder="タイトル"
            rows={1}
            value={title}
          />
        ) : (
          <input
            aria-label="タイトル"
            className={`w-full bg-transparent text-3xl leading-snug font-bold outline-none placeholder:text-muted-foreground ${proposal && title !== '' ? 'underline decoration-tint-green-foreground decoration-dotted decoration-2 underline-offset-8' : ''}`}
            onChange={(event) => {
              onTitleChange(event.currentTarget.value)
            }}
            onKeyDown={handleTitleKeyDown}
            placeholder="タイトル"
            ref={inputRef}
            value={title}
          />
        )}
      </div>
      {belowTitle !== undefined && belowTitle !== null ? (
        <div>{belowTitle}</div>
      ) : null}
    </div>
  )
}
