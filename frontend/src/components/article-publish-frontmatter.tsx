import { Textarea } from '@fohte/ui/textarea'
import { useId } from 'react'

import { frontmatterWithLockedDateLine } from '#article/article-publish-content'
import { hasArticleFrontmatterTemplateValue } from '#article/export'

export type ArticlePublishFrontmatterProps = {
  frontmatter: string
  lockedDateLine?: string | undefined
  templateFrontmatter?: string | undefined
  invalid?: boolean | undefined
  errorId?: string | undefined
  disabled?: boolean | undefined
  onChange: (frontmatter: string) => void
}

export function ArticlePublishFrontmatter({
  frontmatter,
  lockedDateLine,
  templateFrontmatter,
  invalid = false,
  errorId,
  disabled = false,
  onChange,
}: ArticlePublishFrontmatterProps) {
  const inputId = useId()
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
    errorId,
  ]
    .filter((id) => id !== undefined)
    .join(' ')

  return (
    <div className="min-w-0">
      <label className="sr-only" htmlFor={inputId}>
        frontmatter
      </label>
      <Textarea
        aria-describedby={description.length > 0 ? description : undefined}
        aria-invalid={invalid}
        className={`article-publish-frontmatter-input min-h-25 w-full resize-y border-border bg-card font-mono text-base font-normal text-foreground md:text-xs not-focus-visible:aria-invalid:ring-0 ${invalid ? 'border-destructive' : ''}`}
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
        value={frontmatter}
      />
      {lockedDateLine !== undefined || hasTitleTemplate || hasDateTemplate ? (
        <div className="mt-3.5 flex flex-col gap-3.5">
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
          {lockedDateLine !== undefined ? (
            <p className="text-xs leading-relaxed font-normal text-muted-foreground-strong">
              date は初回の公開日時のまま変えられません。
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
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
