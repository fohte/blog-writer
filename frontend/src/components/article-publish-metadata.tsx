import { useEffect, useId, useMemo, useRef, useState } from 'react'

import type { FrontmatterFieldValue } from '#article/frontmatter-fields'
import type { PublishFrontmatterIssue } from '#article/publish-frontmatter-fields'
import { ArticlePublishFrontmatter } from '#components/article-publish-frontmatter'
import { ArticlePublishInfoCard } from '#components/article-publish-info-card'
import { useArticleInfoImagePreviews } from '#components/use-article-info-image-previews'
import type { ExportDestination } from '#lib/article-export-api'

type FrontmatterField = ExportDestination['frontmatter_fields'][number]

type Props = {
  fields: FrontmatterField[]
  values: Record<string, FrontmatterFieldValue>
  issue?: PublishFrontmatterIssue | undefined
  destinationId?: string | undefined
  frontmatter: string
  templateFrontmatter?: string | undefined
  lockedDateLine?: string | undefined
  dateUnavailable: boolean
  disabled?: boolean | undefined
  actionBusy?: boolean | undefined
  initialYamlOpen?: boolean | undefined
  onChange: (frontmatter: string) => void
  onBackToArticle: () => void
}

function issueMessage(issue: PublishFrontmatterIssue) {
  if (issue.kind === 'text')
    return `「${issue.label}」に文字以外の値が入っています。直すと、カードの表示に戻ります。`
  if (issue.kind === 'list')
    return `「${issue.label}」を [sqlite, crdt] の形にしてください。直すと、カードの表示に戻ります。`
  return `YAML の ${String(issue.line)} 行目を読めません。直すと、カードの表示に戻ります。`
}

export function ArticlePublishMetadata({
  fields,
  values,
  issue,
  destinationId,
  frontmatter,
  templateFrontmatter,
  lockedDateLine,
  dateUnavailable,
  disabled = false,
  actionBusy = false,
  initialYamlOpen,
  onChange,
  onBackToArticle,
}: Props) {
  const errorId = useId()
  const [yamlOpen, setYamlOpen] = useState(
    initialYamlOpen ??
      (fields.length === 0 || issue !== undefined || dateUnavailable),
  )
  const previousIssue = useRef(issue !== undefined)
  const previousDateUnavailable = useRef(dateUnavailable)
  const imageTargets = useMemo(
    () =>
      fields.flatMap((field) => {
        const value = values[field.key]
        return field.type === 'image' &&
          typeof value === 'string' &&
          value !== ''
          ? [{ key: field.key, filename: value }]
          : []
      }),
    [fields, values],
  )
  const images = useArticleInfoImagePreviews(destinationId, imageTargets)
  const hasFields = fields.length > 0

  useEffect(() => {
    if (
      (issue !== undefined && !previousIssue.current) ||
      (dateUnavailable && !previousDateUnavailable.current)
    ) {
      setYamlOpen(true)
    }
    previousIssue.current = issue !== undefined
    previousDateUnavailable.current = dateUnavailable
  }, [dateUnavailable, issue])

  useEffect(() => {
    if (actionBusy) setYamlOpen(false)
  }, [actionBusy])

  const showIssue = issue !== undefined
  const showCard = hasFields && !showIssue
  const showTextarea = !hasFields || yamlOpen || showIssue

  return (
    <section className="article-publish-metadata flex min-w-0 flex-col">
      {showCard ? (
        <ArticlePublishInfoCard
          fields={fields}
          imagePreviews={images.previewByKey}
          values={values}
        />
      ) : null}
      {hasFields && !showIssue ? (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
          <button
            className="text-muted-foreground-strong underline underline-offset-4 disabled:cursor-not-allowed disabled:text-muted-foreground-faint disabled:no-underline"
            disabled={disabled || actionBusy}
            onClick={onBackToArticle}
            type="button"
          >
            本文の画面で直す
          </button>
          <button
            aria-expanded={yamlOpen}
            className="text-muted-foreground-strong underline underline-offset-4 disabled:cursor-not-allowed disabled:text-muted-foreground-faint disabled:no-underline"
            disabled={disabled || actionBusy}
            onClick={() => {
              setYamlOpen((open) => !open)
            }}
            type="button"
          >
            YAML を{yamlOpen ? '閉じる' : '開く'}
          </button>
        </div>
      ) : null}
      {showTextarea ? (
        <ArticlePublishFrontmatter
          disabled={disabled || actionBusy}
          frontmatter={frontmatter}
          invalid={showIssue || dateUnavailable}
          errorId={showIssue || dateUnavailable ? errorId : undefined}
          lockedDateLine={lockedDateLine}
          onChange={onChange}
          templateFrontmatter={templateFrontmatter}
        />
      ) : null}
      {showIssue ? (
        <p
          aria-live="assertive"
          className="article-publish-metadata-error border-destructive"
          id={errorId}
          role="alert"
        >
          <span className="font-mono text-destructive">!</span>{' '}
          {issueMessage(issue)}
        </p>
      ) : null}
      {dateUnavailable && !showIssue ? (
        <p className="article-publish-metadata-error" id={errorId} role="alert">
          <span className="font-mono text-destructive">!</span> date を
          2026-11-06 の形にしてください。ファイル名の日付に使います。
        </p>
      ) : null}
    </section>
  )
}
