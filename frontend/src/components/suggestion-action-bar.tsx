import { Button } from '@fohte/ui/button'
import { Kbd } from '@fohte/ui/kbd'

import { altLabel } from '#lib/key-labels'

interface SuggestionNavigation {
  current: number
  total: number
  onNext: () => void
  onPrevious: () => void
}

function joinDetails(...parts: (string | undefined)[]): string {
  return parts
    .filter((part) => part !== undefined && part.length > 0)
    .join(' · ')
}

export interface SuggestionActionBarProps {
  /** `sheet` pins the actions to the bottom of the screen for touch use on phones. */
  presentation?: 'inline' | 'sheet'
  target?: string | undefined
  note?: string | undefined
  showsMarkupAsText?: boolean | undefined
  /** Left out when this is the only suggestion, since there is nowhere to move. */
  navigation?: SuggestionNavigation | undefined
  /** The value the suggestion was made for, given only when it has been rewritten since. */
  staleOriginal?: string | undefined
  onAccept: () => void
  onReject: () => void
}

function StaleWarning({ original }: { original: string }) {
  return (
    <span className="basis-full text-xs leading-relaxed text-muted-foreground">
      <span className="text-foreground">
        <span aria-hidden="true" className="font-mono text-primary">
          !
        </span>{' '}
        提案のあとに書き換えられています。上は今の値との差分です。
      </span>
      <br />
      提案時: {original.length > 0 ? original : '(空)'}
    </span>
  )
}

export function SuggestionActionBar({
  presentation = 'inline',
  target,
  note,
  showsMarkupAsText = false,
  navigation,
  staleOriginal,
  onAccept,
  onReject,
}: SuggestionActionBarProps) {
  if (presentation === 'sheet') {
    const summary = joinDetails(target)
    return (
      <div
        aria-label="提案の操作"
        className="fixed inset-x-0 bottom-0 z-20 flex flex-col gap-2.5 border-t border-border-strong bg-card px-3.5 pt-3 pb-7 font-sans"
        role="group"
      >
        {summary.length > 0 || navigation !== undefined ? (
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground-strong">
              {summary}
            </span>
            {navigation === undefined ? null : (
              <>
                <Button
                  aria-label="前の提案"
                  className="w-11"
                  onClick={navigation.onPrevious}
                  type="button"
                  variant="outline"
                >
                  ‹
                </Button>
                <span className="font-mono text-xs text-muted-foreground-strong">
                  {navigation.current}/{navigation.total}
                </span>
                <Button
                  aria-label="次の提案"
                  className="w-11"
                  onClick={navigation.onNext}
                  type="button"
                  variant="outline"
                >
                  ›
                </Button>
              </>
            )}
          </div>
        ) : null}
        {staleOriginal === undefined ? null : (
          <StaleWarning original={staleOriginal} />
        )}
        {note !== undefined && note.length > 0 ? (
          <span className="suggestion-diff-note truncate text-xs text-muted-foreground">
            {note}
          </span>
        ) : null}
        {showsMarkupAsText ? (
          <span className="text-xs text-muted-foreground">
            文中の HTML やリンクは採用まで文字のまま
          </span>
        ) : null}
        <div className="grid grid-cols-2 gap-2.5">
          <Button
            className="h-12 text-base"
            onClick={onReject}
            type="button"
            variant="outline"
          >
            却下
          </Button>
          <Button
            className="h-12 text-base font-bold"
            onClick={onAccept}
            type="button"
            variant="solid"
          >
            {staleOriginal === undefined ? '採用' : '今の値を置き換える'}
          </Button>
        </div>
      </div>
    )
  }

  const details = joinDetails(
    target,
    navigation === undefined
      ? undefined
      : `${String(navigation.current)} / ${String(navigation.total)}`,
  )

  return (
    <div
      aria-label="提案の操作"
      className={`mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border bg-card px-2.5 py-2 text-xs text-muted-foreground ${staleOriginal === undefined ? 'border-border' : 'border-muted-foreground'}`}
      role="group"
    >
      {staleOriginal === undefined ? null : (
        <StaleWarning original={staleOriginal} />
      )}
      {details.length > 0 ? <span>{details}</span> : null}
      {note !== undefined && note.length > 0 ? (
        <span className="suggestion-diff-note">{note}</span>
      ) : null}
      {showsMarkupAsText ? (
        <span>文中の HTML やリンクは採用まで文字のまま</span>
      ) : null}
      <span className="flex-1" />
      {navigation === undefined ? null : (
        <span>
          <Kbd>{altLabel}]</Kbd> 次の提案
        </span>
      )}
      <Button
        className="font-sans"
        onClick={onReject}
        size="sm"
        type="button"
        variant="outline"
      >
        却下 <Kbd>Esc</Kbd>
      </Button>
      <Button
        className="font-sans"
        onClick={onAccept}
        size="sm"
        type="button"
        variant="solid"
      >
        {staleOriginal === undefined ? (
          <>
            採用 <Kbd>Tab</Kbd>
          </>
        ) : (
          '今の値を置き換える'
        )}
      </Button>
    </div>
  )
}
