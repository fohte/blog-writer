import { Textarea } from '@fohte/ui/textarea'
import { useId } from 'react'

import { frontmatterWithLockedDateLine } from '#article/article-publish-content'
import { hasArticleFrontmatterTemplateValue } from '#article/export'

export type ArticlePublishFrontmatterProps = {
  frontmatter: string
  lockedDateLine?: string | undefined
  templateFrontmatter?: string | undefined
  dateUnavailable: boolean
  disabled?: boolean | undefined
  onChange: (frontmatter: string) => void
}

export function ArticlePublishFrontmatter({
  frontmatter,
  lockedDateLine,
  templateFrontmatter,
  dateUnavailable,
  disabled = false,
  onChange,
}: ArticlePublishFrontmatterProps) {
  const inputId = useId()
  const dateErrorId = `${inputId}-date-error`
  const templateNoteId = `${inputId}-template-note`
  const hasTitleTemplate = hasArticleFrontmatterTemplateValue(
    templateFrontmatter ?? frontmatter,
    'title',
  )
  const hasDateTemplate =
    lockedDateLine === undefined &&
    hasArticleFrontmatterTemplateValue(
      templateFrontmatter ?? frontmatter,
      'date',
    )
  const description = [
    hasTitleTemplate || hasDateTemplate ? templateNoteId : undefined,
    dateUnavailable ? dateErrorId : undefined,
  ]
    .filter((id) => id !== undefined)
    .join(' ')

  return (
    <>
      <dt className="pt-1">
        <label htmlFor={inputId}>frontmatter</label>
      </dt>
      <dd className="min-w-0">
        <Textarea
          aria-describedby={description.length > 0 ? description : undefined}
          aria-invalid={dateUnavailable}
          className="min-h-25 resize-y border-border bg-card px-2.5 py-1.5 font-mono text-xs leading-relaxed font-normal text-foreground not-focus-visible:aria-invalid:ring-0"
          disabled={disabled}
          id={inputId}
          onChange={(event) => {
            const textarea = event.currentTarget
            const proposed = textarea.value
            if (
              lockedDateLine !== undefined &&
              !hasLockedDateLine(proposed, lockedDateLine)
            ) {
              const selection = mapRejectedSelection(
                frontmatter,
                proposed,
                textarea.selectionStart,
                textarea.selectionEnd,
              )
              requestAnimationFrame(() => {
                textarea.setSelectionRange(selection.start, selection.end)
              })
              return
            }
            onChange(proposed)
          }}
          rows={4}
          style={dateUnavailable ? { borderColor: '#ef4444' } : undefined}
          value={frontmatter}
        />
        {lockedDateLine !== undefined ? (
          <p className="mt-1 text-xs leading-relaxed font-normal text-muted-foreground-strong">
            date は初回の公開日時のまま変えられません
          </p>
        ) : null}
        {hasDateTemplate ? (
          <p
            className="text-xs leading-relaxed font-normal text-muted-foreground-strong"
            id={templateNoteId}
          >
            <span className="font-mono">{'{{ title }}'}</span> と{' '}
            <span className="font-mono">{'{{ date }}'}</span>{' '}
            は、書き出すときに記事のタイトルと日付に変わります。
          </p>
        ) : hasTitleTemplate ? (
          <p
            className="text-xs leading-relaxed font-normal text-muted-foreground-strong"
            id={templateNoteId}
          >
            <span className="font-mono">{'{{ title }}'}</span>{' '}
            は、書き出すときに記事のタイトルに変わります。
          </p>
        ) : null}
        {dateUnavailable ? (
          <p
            className="mt-1 text-xs leading-relaxed text-foreground"
            id={dateErrorId}
            role="alert"
          >
            <span className="font-mono text-destructive">!</span> date を
            2026-11-06 の形にしてください。ファイル名の日付に使います。
          </p>
        ) : null}
      </dd>
    </>
  )
}

function hasLockedDateLine(
  frontmatter: string,
  lockedDateLine: string,
): boolean {
  return (
    frontmatterWithLockedDateLine(frontmatter, lockedDateLine) === frontmatter
  )
}

function mapRejectedSelection(
  current: string,
  proposed: string,
  selectionStart: number,
  selectionEnd: number,
): { start: number; end: number } {
  let prefixLength = 0
  while (
    prefixLength < current.length &&
    prefixLength < proposed.length &&
    current[prefixLength] === proposed[prefixLength]
  ) {
    prefixLength += 1
  }

  let suffixLength = 0
  while (
    suffixLength < current.length - prefixLength &&
    suffixLength < proposed.length - prefixLength &&
    current[current.length - suffixLength - 1] ===
      proposed[proposed.length - suffixLength - 1]
  ) {
    suffixLength += 1
  }

  const currentChangedEnd = current.length - suffixLength
  const proposedChangedEnd = proposed.length - suffixLength
  const mapSelection = (selection: number) => {
    if (selection <= prefixLength) return selection
    if (selection >= proposedChangedEnd)
      return selection + currentChangedEnd - proposedChangedEnd
    return prefixLength
  }

  return {
    start: mapSelection(selectionStart),
    end: mapSelection(selectionEnd),
  }
}
