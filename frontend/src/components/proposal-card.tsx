import { Button } from '@fohte/ui/button'

import { SuggestionDiff } from '#components/suggestion-diff'

export interface ProposalCardProps {
  ariaLabel: string
  label: string
  /** The current value of the field the proposal replaces. */
  original: string
  replacement: string
  note?: string | undefined
  /** The value the proposal was made against, given only when the field has changed since. */
  staleOriginal?: string | undefined
  onAccept: () => void
  onReject: () => void
}

export function ProposalCard({
  ariaLabel,
  label,
  original,
  replacement,
  note,
  staleOriginal,
  onAccept,
  onReject,
}: ProposalCardProps) {
  const stale = staleOriginal !== undefined

  return (
    <div
      aria-label={ariaLabel}
      className="flex flex-col gap-2 border border-dashed border-tint-green-foreground p-2.5 text-sm leading-relaxed"
      role="group"
    >
      <span className="font-mono text-xs text-muted-foreground">{label}</span>
      {stale ? (
        <p className="border border-muted-foreground bg-muted px-2 py-1.5 text-xs">
          <span aria-hidden="true" className="font-mono text-destructive">
            !
          </span>{' '}
          提案のあとに書き換えられています。下は今の値との差分です。
          <span className="block whitespace-pre-wrap text-muted-foreground">
            提案時: {staleOriginal.length > 0 ? staleOriginal : '(空)'}
          </span>
        </p>
      ) : null}
      <SuggestionDiff original={original} replacement={replacement} />
      {note === undefined || note.length === 0 ? null : (
        <span className="text-xs text-muted-foreground">{note}</span>
      )}
      <div className="flex justify-end gap-2 max-md:grid max-md:grid-cols-2 max-md:gap-2.5">
        <Button
          className="max-md:h-11"
          onClick={onReject}
          size="sm"
          type="button"
          variant="outline"
        >
          却下
        </Button>
        <Button
          className="max-md:h-11"
          onClick={onAccept}
          size="sm"
          type="button"
          variant="solid"
        >
          {stale ? '今の値を置き換える' : '採用'}
        </Button>
      </div>
    </div>
  )
}
