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
  const hasDateTemplate = hasArticleFrontmatterTemplateValue(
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
            const next = frontmatterWithLockedDateLine(proposed, lockedDateLine)
            const selection =
              lockedDateLine === undefined
                ? textarea.selectionStart
                : lockedDateSelection(
                    proposed,
                    textarea.selectionStart,
                    lockedDateLine,
                  )
            onChange(next)
            if (next !== proposed) {
              requestAnimationFrame(() => {
                textarea.setSelectionRange(selection, selection)
              })
            }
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

function lockedDateSelection(
  proposed: string,
  selectionStart: number,
  dateLine: string,
): number {
  const lines = proposed.split('\n')
  const firstDateIndex = lines.findIndex((line) => /^date:/.test(line))
  if (firstDateIndex < 0) return selectionStart

  let lineStart = 0
  let selectionDelta = 0
  for (const [index, line] of lines.entries()) {
    const lineEnd = lineStart + line.length
    if (index === firstDateIndex) {
      if (selectionStart >= lineStart && selectionStart <= lineEnd)
        return lineStart + selectionDelta + dateLine.length
      if (selectionStart > lineEnd)
        selectionDelta += dateLine.length - line.length
    } else if (/^date:/.test(line) && selectionStart >= lineStart) {
      if (selectionStart <= lineEnd)
        return Math.max(0, lineStart + selectionDelta)
      selectionDelta -= line.length + 1
    }
    lineStart = lineEnd + 1
  }
  return Math.max(0, selectionStart + selectionDelta)
}
