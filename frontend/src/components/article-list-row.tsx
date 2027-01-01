import { formatLocalDate } from '#article/format-local-date'
import { ArticleRowMenu } from '#components/article-row-menu'
import type { ArticleSummary } from '#lib/sync-client'

export interface ArticleListRowProps {
  title: string
  createdAt: number
  summary?: ArticleSummary | undefined
  publicationLabel?: string | undefined
  syncLabel?: string | undefined
  /** Replaces the summary while a copy of this article waits for its content. */
  duplicating?: boolean | undefined
  /** The article cannot be opened: the browser is offline and it is not on this device. */
  unavailable?: boolean | undefined
  onOpen: () => void
  onDuplicate: () => void
  onTrash: () => void
}

function formatArticleSummary({ memoCount, bodyIsEmpty }: ArticleSummary) {
  return [
    ...(memoCount > 0 ? [`メモ ${String(memoCount)}`] : []),
    ...(bodyIsEmpty ? ['本文なし'] : []),
  ].join(' · ')
}

export function ArticleListRow({
  title,
  createdAt,
  summary,
  publicationLabel,
  syncLabel,
  duplicating = false,
  unavailable = false,
  onOpen,
  onDuplicate,
  onTrash,
}: ArticleListRowProps) {
  const shownSummary = duplicating || unavailable ? undefined : summary

  return (
    <li
      className={`relative flex flex-wrap items-baseline gap-x-4 gap-y-1.5 border-b border-border px-2 py-4 ${unavailable ? '' : 'hover:bg-card'}`}
    >
      {/* The pseudo-element stretches the button over the row so the whole row opens the article. */}
      <button
        className="min-w-0 grow basis-88 text-left text-base font-bold wrap-anywhere outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:outline-ring aria-disabled:cursor-default aria-disabled:text-muted-foreground"
        // Not `disabled`, so that focus says which article the menu after it acts on.
        aria-disabled={unavailable}
        onClick={unavailable ? undefined : onOpen}
        type="button"
      >
        {title}
      </button>
      {shownSummary !== undefined && shownSummary.proposalCount > 0 ? (
        <span className="font-mono text-xs text-tint-green-foreground">
          提案 {shownSummary.proposalCount}
        </span>
      ) : null}
      <span className="font-mono text-xs text-muted-foreground-strong empty:hidden">
        {shownSummary !== undefined ? formatArticleSummary(shownSummary) : null}
      </span>
      {publicationLabel !== undefined ? (
        <span className="font-mono text-xs text-muted-foreground-strong">
          {publicationLabel}
        </span>
      ) : null}
      {syncLabel !== undefined ? (
        <span className="font-mono text-xs text-muted-foreground-strong">
          {syncLabel}
        </span>
      ) : null}
      {unavailable ? (
        <span className="font-mono text-xs text-muted-foreground">
          開けません
        </span>
      ) : null}
      {duplicating ? (
        <span className="font-mono text-xs text-muted-foreground-strong">
          ◐ 複製中
        </span>
      ) : null}
      <span className="w-28 text-right font-mono text-xs text-muted-foreground-strong">
        作成{' '}
        <time dateTime={new Date(createdAt).toISOString()}>
          {formatLocalDate(createdAt)}
        </time>
      </span>
      <ArticleRowMenu
        duplicateDisabled={unavailable}
        onDuplicate={onDuplicate}
        onTrash={onTrash}
      />
    </li>
  )
}
