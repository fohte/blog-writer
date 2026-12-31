import type { Change } from '@codemirror/merge'
import { presentableDiff } from '@codemirror/merge'
import type { ReactNode } from 'react'

export interface SuggestionDiffProps {
  original: string
  replacement: string
  inline?: boolean
  mode?: 'changes' | 'whole'
}

function removedText(text: string, key?: string): ReactNode {
  return (
    <del
      className="suggestion-diff-removed bg-tint-red text-tint-red-foreground line-through decoration-tint-red-foreground"
      key={key}
    >
      {text}
    </del>
  )
}

function addedText(
  text: string,
  key?: string,
  underlineOffset:
    'underline-offset-4' | 'underline-offset-5' = 'underline-offset-4',
): ReactNode {
  return (
    <ins
      className={`suggestion-diff-added bg-tint-green text-tint-green-foreground underline decoration-tint-green-foreground ${underlineOffset}`}
      key={key}
    >
      {text}
    </ins>
  )
}

function renderChanges(
  original: string,
  replacement: string,
  changes: readonly Change[],
): ReactNode {
  if (changes.length === 0) return replacement

  const parts: ReactNode[] = []
  let originalPosition = 0
  let replacementPosition = 0

  changes.forEach((change, index) => {
    if (change.fromA > originalPosition) {
      const unchangedLength = change.fromA - originalPosition
      parts.push(
        replacement.slice(
          replacementPosition,
          replacementPosition + unchangedLength,
        ),
      )
      replacementPosition += unchangedLength
    }
    if (change.toA > change.fromA) {
      parts.push(
        removedText(
          original.slice(change.fromA, change.toA),
          `removed-${String(index)}`,
        ),
      )
    }
    if (change.toB > change.fromB) {
      parts.push(
        addedText(
          replacement.slice(change.fromB, change.toB),
          `added-${String(index)}`,
        ),
      )
    }
    originalPosition = change.toA
    replacementPosition = change.toB
  })

  if (originalPosition < original.length) {
    parts.push(replacement.slice(replacementPosition))
  }
  return parts
}

export function SuggestionDiff({
  original,
  replacement,
  inline = false,
  mode = 'changes',
}: SuggestionDiffProps) {
  const Tag = inline ? 'span' : 'div'
  const wholeReplacement = (
    <>
      {original.length > 0 ? removedText(original) : null}
      {original.length > 0 ? ' ' : null}
      {addedText(replacement, undefined, 'underline-offset-5')}
    </>
  )

  return (
    <Tag aria-label="提案差分" className="suggestion-diff">
      <Tag className="suggestion-diff-text whitespace-pre-wrap">
        {mode === 'whole'
          ? wholeReplacement
          : renderChanges(
              original,
              replacement,
              presentableDiff(original, replacement),
            )}
      </Tag>
    </Tag>
  )
}
