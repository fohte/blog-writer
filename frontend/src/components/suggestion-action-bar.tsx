import { Button } from '@fohte/ui/button'
import { Checkbox } from '@fohte/ui/checkbox'
import { Kbd } from '@fohte/ui/kbd'

import type { ArticleProposalSelection } from '#components/article-proposal-types'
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
  staleOriginals?: Partial<Record<'title' | 'slug', string>> | undefined
  selection?: ArticleProposalSelection | undefined
  onSelectionPointerDown?: (() => void) | undefined
  acceptDisabled?: boolean | undefined
  acceptLabel?: string | undefined
  tabAcceptEnabled?: boolean | undefined
  onAccept: () => void
  onReject: () => void
}

function StaleWarning({
  original,
  originals,
}: {
  original?: string | undefined
  originals?: Partial<Record<'title' | 'slug', string>> | undefined
}) {
  const values = [
    ...(original !== undefined ? [[undefined, original] as const] : []),
    ...(['title', 'slug'] as const).flatMap((field) =>
      originals?.[field] === undefined
        ? []
        : [
            [
              field === 'title' ? 'タイトル' : 'slug',
              originals[field],
            ] as const,
          ],
    ),
  ]

  return (
    <span className="basis-full text-xs leading-relaxed text-muted-foreground">
      <span className="text-foreground">
        <span aria-hidden="true" className="font-mono text-primary">
          !
        </span>{' '}
        提案のあとに書き換えられています。上は今の値との差分です。
      </span>
      {values.map(([field, value]) => (
        <span className="block" key={field ?? 'original'}>
          {field === undefined
            ? '提案時: '
            : field === 'slug'
              ? '提案時の slug: '
              : '提案時のタイトル: '}
          {value.length > 0 ? value : '(空)'}
        </span>
      ))}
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
  staleOriginals,
  selection,
  onSelectionPointerDown,
  acceptDisabled = false,
  acceptLabel,
  tabAcceptEnabled,
  onAccept,
  onReject,
}: SuggestionActionBarProps) {
  const stale =
    staleOriginal !== undefined ||
    (staleOriginals !== undefined && Object.keys(staleOriginals).length > 0)
  const acceptsOnTab = tabAcceptEnabled ?? (!stale && !acceptDisabled)
  const label = acceptLabel ?? (stale ? '今の値を置き換える' : '採用')
  const selectionControls = selection ? (
    <div
      aria-label="採用する項目"
      className={`flex items-center text-foreground ${presentation === 'sheet' ? 'gap-6' : 'gap-3 text-xs'}`}
      role="group"
      style={{ fontSize: presentation === 'sheet' ? 15 : undefined }}
    >
      <label
        className={`inline-flex items-center ${presentation === 'sheet' ? 'h-11 gap-2' : 'h-5 gap-1.5'}`}
        onPointerDown={(event) => {
          event.preventDefault()
          onSelectionPointerDown?.()
        }}
      >
        <Checkbox
          aria-label="タイトルを採用"
          checked={selection.title}
          className={`${presentation === 'sheet' ? 'size-4.5' : 'size-3.5'} border-muted-foreground-strong`}
          onCheckedChange={(checked) => {
            selection.onTitleChange(checked)
          }}
        />
        タイトル
      </label>
      <label
        className={`inline-flex items-center ${presentation === 'sheet' ? 'h-11 gap-2' : 'h-5 gap-1.5'}`}
        onPointerDown={(event) => {
          event.preventDefault()
          onSelectionPointerDown?.()
        }}
      >
        <Checkbox
          aria-label="slug を採用"
          checked={selection.slug}
          className={`${presentation === 'sheet' ? 'size-4.5' : 'size-3.5'} border-muted-foreground-strong`}
          onCheckedChange={(checked) => {
            selection.onSlugChange(checked)
          }}
        />
        slug
      </label>
    </div>
  ) : null

  if (presentation === 'sheet') {
    const summary = target ?? ''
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
        {!stale ? null : (
          <StaleWarning original={staleOriginal} originals={staleOriginals} />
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
        {selectionControls}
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
            disabled={acceptDisabled}
            onClick={onAccept}
            type="button"
            variant="solid"
            className="h-12 text-base font-bold disabled:border-border disabled:bg-border disabled:text-muted-foreground-strong disabled:opacity-100"
          >
            {label}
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
      className={`mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 border bg-card px-2.5 py-2 text-xs text-muted-foreground ${stale ? 'border-muted-foreground' : 'border-border'}`}
      role="group"
    >
      {!stale ? null : (
        <StaleWarning original={staleOriginal} originals={staleOriginals} />
      )}
      {details.length > 0 ? <span>{details}</span> : null}
      {note !== undefined && note.length > 0 ? (
        <span className="suggestion-diff-note">{note}</span>
      ) : null}
      {showsMarkupAsText ? (
        <span>文中の HTML やリンクは採用まで文字のまま</span>
      ) : null}
      {selection ? <span aria-hidden className="basis-full h-0" /> : null}
      {selectionControls}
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
        disabled={acceptDisabled}
        onClick={onAccept}
        size="sm"
        type="button"
        variant="solid"
        className="font-sans disabled:border-border disabled:bg-border disabled:text-muted-foreground-strong disabled:opacity-100"
      >
        {acceptsOnTab ? (
          <>
            {label} <Kbd>Tab</Kbd>
          </>
        ) : (
          label
        )}
      </Button>
    </div>
  )
}
