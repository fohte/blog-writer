import { Button } from '@fohte/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@fohte/ui/select'
import { Textarea } from '@fohte/ui/textarea'
import { useId, useState } from 'react'

import {
  getArticleExportTargetState,
  hasArticleFrontmatterTemplateValue,
} from '#article/export'
import { formatLocalTime } from '#article/format-local-date'
import { ArticlePublishSlug } from '#components/article-publish-slug'
import { TextDiffView } from '#components/text-diff-view'
import type { ArticlePull, ExportDestination } from '#lib/article-export-api'

export type ArticlePublishViewProps = {
  destinations: ExportDestination[]
  selectedDestinationId?: string | undefined
  destinationUnavailable?: boolean | undefined
  slug: string
  frontmatter: string
  resolvedFrontmatter: string
  diff?:
    | {
        original: string
        modified: string
        added: number
        removed: number
        fetchedAt: number
      }
    | undefined
  busyAction?: 'diff' | 'publish' | undefined
  canPublish?: boolean | undefined
  error?: string | undefined
  publishedUrl?: string | undefined
  openPull?: ArticlePull | undefined
  onDestinationChange: (destinationId: string) => void
  onSlugChange: (slug: string | undefined) => boolean
  onFrontmatterChange: (frontmatter: string) => void
  onShowDiff: () => void
  onPublish: () => void
}

const formatLabels: Record<ExportDestination['format'], string> = {
  markdown: 'Markdown',
  mdx: 'MDX',
}

export function ArticlePublishView({
  destinations,
  selectedDestinationId,
  destinationUnavailable = false,
  slug,
  frontmatter,
  resolvedFrontmatter,
  diff,
  busyAction,
  canPublish = false,
  error,
  publishedUrl,
  openPull,
  onDestinationChange,
  onSlugChange,
  onFrontmatterChange,
  onShowDiff,
  onPublish,
}: ArticlePublishViewProps) {
  const busy = busyAction !== undefined
  const [slugEditing, setSlugEditing] = useState(slug === '')
  const frontmatterInputId = useId()
  const frontmatterDateErrorId = `${frontmatterInputId}-date-error`
  const frontmatterTemplateNoteId = `${frontmatterInputId}-template-note`
  const selectedDestination = destinations.find(
    ({ id }) => id === selectedDestinationId,
  )
  const destinationFacts =
    selectedDestination === undefined
      ? []
      : [
          ['リポジトリ', selectedDestination.repository],
          ['取り込み先', selectedDestination.base_branch],
          ['パス', selectedDestination.path_template],
          ['形式', formatLabels[selectedDestination.format]],
        ]
  const pathTemplate = selectedDestination?.path_template ?? ''
  const exportTargetState = getArticleExportTargetState(
    pathTemplate,
    slug,
    resolvedFrontmatter,
  )
  const resolvedPath =
    selectedDestination === undefined
      ? undefined
      : exportTargetState.target?.path
  const dateUnavailable = exportTargetState.dateIssue === 'missing'
  const hasTitleTemplate = hasArticleFrontmatterTemplateValue(
    frontmatter,
    'title',
  )
  const hasDateTemplate = hasArticleFrontmatterTemplateValue(
    frontmatter,
    'date',
  )
  const hasTemplateNote = hasTitleTemplate || hasDateTemplate
  const frontmatterDescription = [
    hasTemplateNote ? frontmatterTemplateNoteId : undefined,
    dateUnavailable ? frontmatterDateErrorId : undefined,
  ]
    .filter((id) => id !== undefined)
    .join(' ')
  const openPullLabel =
    openPull === undefined ? undefined : `PR #${String(openPull.number)}`

  return (
    <section aria-label="PR を作成" className="flex flex-col gap-5">
      {destinationUnavailable ? (
        <p className="text-sm text-muted-foreground-strong" role="status">
          保存済みの公開先は利用できません。公開先を選び直してください。
        </p>
      ) : null}
      <div className="flex flex-col gap-2 border border-border px-3.5 py-3 font-mono text-xs text-muted-foreground-strong">
        <label className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          公開先
          <Select
            disabled={busy}
            onValueChange={(value) => {
              if (value !== null) onDestinationChange(value)
            }}
            value={selectedDestinationId ?? null}
          >
            <SelectTrigger aria-label="公開先" className="min-w-48">
              <SelectValue placeholder="公開先を選択" />
            </SelectTrigger>
            <SelectContent>
              {destinations.map(({ id }) => (
                <SelectItem key={id} value={id}>
                  {id}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </label>
        <dl className="flex flex-col gap-1.5 empty:hidden">
          {destinationFacts.map(([label, value]) => (
            <div className="flex gap-4" key={label}>
              <dt className="w-18 shrink-0">{label}</dt>
              <dd className="min-w-0 wrap-anywhere text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="grid gap-5 md:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <ArticlePublishSlug
            disabled={busy}
            editing={slugEditing}
            frontmatter={frontmatter}
            onEditingChange={setSlugEditing}
            onSlugChange={onSlugChange}
            pathTemplate={pathTemplate}
            slug={slug}
          />
          {!slugEditing && resolvedPath !== undefined ? (
            <p
              aria-label="解決後のパス"
              className="font-mono wrap-anywhere text-muted-foreground-strong"
              style={{ fontSize: 11 }}
            >
              → {resolvedPath}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col gap-1.5">
          <label
            className="text-xs font-bold text-muted-foreground-strong"
            htmlFor={frontmatterInputId}
          >
            frontmatter
          </label>
          <Textarea
            aria-invalid={dateUnavailable}
            aria-describedby={frontmatterDescription || undefined}
            className="font-mono text-xs leading-relaxed font-normal text-foreground not-focus-visible:aria-invalid:ring-0"
            disabled={busy}
            id={frontmatterInputId}
            onChange={(event) => {
              onFrontmatterChange(event.currentTarget.value)
            }}
            rows={5}
            style={dateUnavailable ? { borderColor: '#ef4444' } : undefined}
            value={frontmatter}
          />
          {hasDateTemplate ? (
            <p
              className="text-xs leading-relaxed font-normal text-muted-foreground-strong"
              id={frontmatterTemplateNoteId}
            >
              <span className="font-mono">{'{{ title }}'}</span> と{' '}
              <span className="font-mono">{'{{ date }}'}</span>{' '}
              は、書き出すときに記事のタイトルと日付に変わります。
            </p>
          ) : hasTitleTemplate ? (
            <p
              className="text-xs leading-relaxed font-normal text-muted-foreground-strong"
              id={frontmatterTemplateNoteId}
            >
              <span className="font-mono">{'{{ title }}'}</span>{' '}
              は、書き出すときに記事のタイトルに変わります。
            </p>
          ) : null}
          {dateUnavailable ? (
            <p
              className="text-xs leading-relaxed font-normal text-foreground"
              id={frontmatterDateErrorId}
              role="alert"
            >
              <span className="font-mono text-destructive">!</span> date を
              2026-11-06 の形にしてください。パスの日付に使います。
            </p>
          ) : null}
        </div>
      </div>
      {diff !== undefined ? (
        <section className="flex flex-col gap-2">
          <div className="flex flex-wrap items-baseline gap-x-3">
            <h2 className="text-base font-bold">
              公開先の現在のファイルとの差分
            </h2>
            <span className="font-mono text-xs text-muted-foreground-strong">
              +{diff.added} −{diff.removed} · 取得{' '}
              {formatLocalTime(diff.fetchedAt)}
            </span>
          </div>
          <TextDiffView
            modified={diff.modified}
            modifiedLabel="公開する内容"
            original={diff.original}
            originalLabel="公開先の内容"
          />
        </section>
      ) : null}
      {busy ? (
        <p
          aria-live="polite"
          className="text-sm text-muted-foreground-strong"
          role="status"
        >
          {busyAction === 'publish'
            ? openPullLabel === undefined
              ? 'PR を作成しています…'
              : `${openPullLabel} に追加しています…`
            : '公開先を確認しています…'}
        </p>
      ) : null}
      {error !== undefined && error.length > 0 ? (
        <p
          aria-live="assertive"
          className="text-sm text-destructive"
          role="alert"
        >
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <span className="flex-1 basis-75 text-sm leading-relaxed text-muted-foreground-strong">
          {publishedUrl !== undefined ? (
            <>
              PR に反映しました。{' '}
              <a
                className="text-primary underline-offset-4 hover:underline"
                href={publishedUrl}
                rel="noreferrer"
                target="_blank"
              >
                PR を開く
              </a>
            </>
          ) : (
            <>
              {openPull !== undefined ? (
                <>
                  open な{' '}
                  <a
                    className="text-primary underline-offset-4 hover:underline"
                    href={openPull.url}
                    rel="noreferrer"
                    target="_blank"
                  >
                    {openPullLabel}
                  </a>{' '}
                  があるので、そこにコミットを追加します。
                </>
              ) : null}
              {diff !== undefined
                ? '差分の確認後に公開先が変わっていたら、差分の確認からやり直します。'
                : `${openPull === undefined ? '作成' : '追加'}する前に、公開先の現在のファイルとの差分を確認します。`}
            </>
          )}
        </span>
        <Button
          disabled={
            busy ||
            slugEditing ||
            selectedDestinationId == null ||
            resolvedPath === undefined
          }
          onClick={onShowDiff}
          type="button"
          variant={diff === undefined ? 'solid' : 'outline'}
        >
          差分を見る
        </Button>
        {diff !== undefined ? (
          <Button
            disabled={busy || slugEditing || !canPublish}
            onClick={onPublish}
            type="button"
            variant="solid"
          >
            {openPullLabel === undefined
              ? 'PR を作成'
              : `${openPullLabel} に追加する`}
          </Button>
        ) : null}
      </div>
    </section>
  )
}
