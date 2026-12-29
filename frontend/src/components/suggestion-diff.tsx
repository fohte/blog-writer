import type { Change } from '@codemirror/merge'
import { presentableDiff } from '@codemirror/merge'
import type { ReactNode } from 'react'

export interface SuggestionDiffProps {
  original: string
  replacement: string
  inline?: boolean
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
        <del
          className="suggestion-diff-removed bg-tint-red text-tint-red-foreground line-through decoration-tint-red-foreground"
          key={`removed-${String(index)}`}
        >
          {original.slice(change.fromA, change.toA)}
        </del>,
      )
    }
    if (change.toB > change.fromB) {
      parts.push(
        <ins
          className="suggestion-diff-added bg-tint-green text-tint-green-foreground underline decoration-tint-green-foreground underline-offset-4"
          key={`added-${String(index)}`}
        >
          {replacement.slice(change.fromB, change.toB)}
        </ins>,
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
}: SuggestionDiffProps) {
  const Tag = inline ? 'span' : 'div'

  return (
    <Tag aria-label="提案差分" className="suggestion-diff">
      <Tag className="suggestion-diff-text whitespace-pre-wrap">
        {renderChanges(
          original,
          replacement,
          presentableDiff(original, replacement),
        )}
      </Tag>
    </Tag>
  )
}
