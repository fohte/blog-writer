import { Button } from '@fohte/ui/button'
import type { RefObject } from 'react'
import { useRef } from 'react'
import { isSeq, parseDocument } from 'yaml'

import { getArticlePublishActionLabel } from '#article/article-publish-action-label'
import type {
  ArticlePublishImportChange,
  ArticlePublishImportChoice,
} from '#article/article-publish-import'
import { ArticlePublishDiffView } from '#components/article-publish-diff-view'
import { useMeasuredLineClamp } from '#hooks/use-measured-line-clamp'
import type { ExportDestination } from '#lib/article-export-api'
import type { ArticleFileSyncChangedLine } from '#lib/article-file-sync-diff-lines'
import { getArticleFileSyncChangedLines } from '#lib/article-file-sync-diff-lines'

type Pull = { number: number; url: string }

type Props = {
  changes: ArticlePublishImportChange[]
  bodyChanges: ArticlePublishImportChange[]
  choices: Record<string, ArticlePublishImportChoice | undefined>
  bodyChanged: boolean
  imported: boolean
  undoAvailable: boolean
  canImport: boolean
  checking?: boolean | undefined
  showSkipWarning?: boolean | undefined
  skipAction?: 'create' | 'update' | undefined
  canSkip?: boolean | undefined
  pull?: Pull | undefined
  publishedArticle?: boolean | undefined
  contentOpen?: boolean | undefined
  onContentOpenChange?: ((open: boolean) => void) | undefined
  frontmatterFields: Pick<
    ExportDestination['frontmatter_fields'][number],
    'key' | 'type'
  >[]
  onChoose: (id: string, choice: ArticlePublishImportChoice) => void
  expandedIds: string[]
  onToggleExpanded: (id: string) => void
  onImport: () => void
  onSkip?: (() => void) | undefined
  onUndo: () => void
}

function getFieldType(
  change: ArticlePublishImportChange,
  frontmatterFields: Props['frontmatterFields'],
) {
  if (change.kind !== 'frontmatter') return undefined
  const key = change.id.startsWith('body:frontmatter:')
    ? change.id.slice('body:frontmatter:'.length)
    : change.id.slice('frontmatter:'.length)
  return frontmatterFields.find((field) => field.key === key)?.type
}

function listItems(value: string | undefined): string[] | undefined {
  if (value === undefined) return []
  const document = parseDocument(value)
  const parsed: unknown =
    document.errors.length === 0 ? document.toJSON() : undefined
  return isStringArray(parsed) ? parsed : undefined
}

function getChangeDiffLines(
  changes: ArticlePublishImportChange[],
  frontmatterFields: Props['frontmatterFields'],
  bodyChanges = false,
): (ArticleFileSyncChangedLine & { presentation?: 'tag' | undefined })[] {
  return changes.flatMap((change) => {
    const fieldType = getFieldType(change, frontmatterFields)
    const originalValue = bodyChanges ? change.githubValue : change.bodyValue
    const modifiedValue = bodyChanges ? change.bodyValue : change.githubValue
    const originalList =
      fieldType === 'list' ? listItems(originalValue) : undefined
    const modifiedList =
      fieldType === 'list' ? listItems(modifiedValue) : undefined
    const hasRenderedListComment =
      originalList !== undefined &&
      modifiedList !== undefined &&
      originalList.length === modifiedList.length &&
      originalList.every((item, index) => item === modifiedList[index]) &&
      originalValue !== modifiedValue
    const isTagDiff =
      originalList !== undefined &&
      modifiedList !== undefined &&
      !hasRenderedListComment
    const original =
      originalList !== undefined && !hasRenderedListComment
        ? originalList.join('\n')
        : (originalValue ?? '')
    const modified =
      modifiedList !== undefined && !hasRenderedListComment
        ? modifiedList.join('\n')
        : (modifiedValue ?? '')
    return getArticleFileSyncChangedLines(original, modified)
      .filter(
        ({ kind, text }) =>
          text !== '' ||
          (kind === 'removed'
            ? originalValue !== undefined && originalValue !== ''
            : modifiedValue !== undefined && modifiedValue !== ''),
      )
      .map((line) => ({
        ...line,
        presentation: isTagDiff ? ('tag' as const) : undefined,
      }))
  })
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((item: unknown) => typeof item === 'string')
  )
}

function hasYamlComments(node: unknown): boolean {
  if (typeof node !== 'object' || node === null) return false
  if (
    ('comment' in node && typeof node.comment === 'string') ||
    ('commentBefore' in node && typeof node.commentBefore === 'string')
  )
    return true
  return isSeq(node) && node.items.some(hasYamlComments)
}

function ChoiceOption({
  change,
  side,
  choice,
  expandedIds,
  frontmatterFields,
  onChoose,
  onToggleExpanded,
}: {
  change: ArticlePublishImportChange
  side: ArticlePublishImportChoice
  choice: ArticlePublishImportChoice | undefined
  expandedIds: string[]
  frontmatterFields: Props['frontmatterFields']
  onChoose: Props['onChoose']
  onToggleExpanded: Props['onToggleExpanded']
}) {
  const id = `${change.id}:${side}`
  const value = side === 'github' ? change.githubValue : change.bodyValue
  const fieldType = getFieldType(change, frontmatterFields)
  const expanded = expandedIds.includes(id)
  const valueRef = useRef<HTMLSpanElement>(null)
  const remainingLines = useMeasuredLineClamp(
    valueRef,
    value ?? '消しました',
    expanded,
    fieldType !== 'list',
  )

  const selected = choice === side
  const muted = choice !== undefined && !selected
  return (
    <div
      className={`flex flex-col border ${selected ? 'border-foreground bg-card text-foreground' : `border-border ${muted ? 'text-muted-foreground-strong' : 'text-foreground'}`}`}
    >
      <button
        aria-checked={selected}
        aria-label={
          side === 'github' ? 'GitHub の内容を残す' : '本文の内容を残す'
        }
        className="flex w-full items-baseline gap-3 px-3.5 py-2.5 text-left text-sm leading-relaxed"
        onClick={() => {
          onChoose(change.id, side)
        }}
        role="radio"
        type="button"
      >
        <span
          aria-hidden="true"
          className={`mt-1 size-3.5 shrink-0 rounded-full border ${selected ? 'border-4 border-foreground' : 'border-muted-foreground-strong'}`}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-xs text-muted-foreground-strong">
            {side === 'github' ? 'GitHub' : '本文'}
          </span>
          <Value
            expanded={expanded}
            fieldType={fieldType}
            muted={muted}
            textRef={valueRef}
            value={value}
          />
        </span>
      </button>
      {remainingLines > 0 || expanded ? (
        <button
          aria-expanded={expanded}
          className="mb-2 ml-10 mr-3.5 self-start text-xs text-muted-foreground-strong underline underline-offset-4"
          onClick={() => {
            onToggleExpanded(id)
          }}
          type="button"
        >
          {expanded
            ? '折りたたむ'
            : `残りの ${String(remainingLines)} 行を見る`}
        </button>
      ) : null}
    </div>
  )
}

function Value({
  value,
  expanded,
  fieldType,
  muted,
  textRef,
}: {
  value: string | undefined
  expanded: boolean
  fieldType?: Props['frontmatterFields'][number]['type'] | undefined
  muted: boolean
  textRef?: RefObject<HTMLSpanElement | null> | undefined
}) {
  const codeBlock = /^\s*(?:```|~~~)/u.test(value ?? '')
  const mutedValue = muted || value === undefined
  const document =
    fieldType === 'list' && value !== undefined
      ? parseDocument(value)
      : undefined
  const listValue: unknown =
    document?.errors.length === 0 ? document.toJSON() : undefined
  const hasListComments =
    document !== undefined &&
    (typeof document.commentBefore === 'string' ||
      typeof document.comment === 'string' ||
      hasYamlComments(document.contents))
  if (isStringArray(listValue) && !hasListComments) {
    return (
      <span className="flex flex-wrap gap-1.5 py-0.5">
        {listValue.map((item, index) => (
          <span
            className={`bg-article-info-tag px-2 py-1 font-mono text-xs leading-none ${muted ? 'text-muted-foreground-strong' : 'text-foreground'}`}
            key={`${item}-${String(index)}`}
          >
            {item}
          </span>
        ))}
      </span>
    )
  }
  return (
    <span
      ref={textRef}
      className={`${expanded ? '' : 'line-clamp-6'} whitespace-pre-wrap break-words text-sm leading-relaxed ${codeBlock ? 'font-mono' : ''} ${mutedValue ? 'text-muted-foreground-strong' : ''}`}
    >
      {value ?? '消しました'}
    </span>
  )
}

function ChoiceGroup({
  change,
  choice,
  expandedIds,
  frontmatterFields,
  onChoose,
  onToggleExpanded,
  showLabel,
}: {
  change: ArticlePublishImportChange
  choice: ArticlePublishImportChoice | undefined
  expandedIds: string[]
  frontmatterFields: Props['frontmatterFields']
  onChoose: Props['onChoose']
  onToggleExpanded: Props['onToggleExpanded']
  showLabel: boolean
}) {
  return (
    <div
      aria-label={`${change.label} の残す方`}
      className="flex min-w-0 flex-col gap-2"
      role="radiogroup"
    >
      {showLabel ? <h4 className="text-sm font-bold">{change.label}</h4> : null}
      {(['github', 'body'] as const).map((side) => {
        return (
          <ChoiceOption
            change={change}
            choice={choice}
            expandedIds={expandedIds}
            frontmatterFields={frontmatterFields}
            key={side}
            onChoose={onChoose}
            onToggleExpanded={onToggleExpanded}
            side={side}
          />
        )
      })}
    </div>
  )
}

function ImportSummary({
  bodyChanged,
  pull,
  publishedArticle,
  contentOpen,
  onContentOpenChange,
}: {
  bodyChanged: boolean
  pull?: Pull | undefined
  publishedArticle: boolean
  contentOpen: boolean
  onContentOpenChange?: ((open: boolean) => void) | undefined
}) {
  return (
    <p className="text-sm leading-relaxed text-foreground">
      <span className="font-mono text-destructive">!</span>{' '}
      {publishedArticle ? (
        bodyChanged ? (
          '公開済みの記事と本文の両方に変更があります。'
        ) : (
          '公開済みの記事に、本文にない変更があります。'
        )
      ) : pull === undefined ? (
        bodyChanged ? (
          'GitHub と本文の両方に変更があります。'
        ) : (
          'GitHub に、本文にない変更があります。'
        )
      ) : (
        <>
          <a
            className="font-mono text-destructive underline-offset-4 hover:underline"
            href={pull.url}
            rel="noreferrer"
            target="_blank"
          >
            PR #{String(pull.number)}
          </a>
          {bodyChanged
            ? ' と本文の両方に変更があります。'
            : ' に、本文にない変更があります。'}
        </>
      )}{' '}
      <button
        aria-expanded={contentOpen}
        className="whitespace-nowrap text-muted-foreground-strong underline underline-offset-4"
        onClick={() => {
          onContentOpenChange?.(!contentOpen)
        }}
        type="button"
      >
        {contentOpen ? '内容を閉じる' : '内容を見る'}
      </button>
    </p>
  )
}

export function ArticlePublishImportNotice({
  changes,
  bodyChanges,
  choices,
  bodyChanged,
  imported,
  undoAvailable,
  canImport,
  checking = false,
  showSkipWarning = false,
  skipAction = 'update',
  pull,
  publishedArticle = false,
  contentOpen = false,
  onContentOpenChange,
  frontmatterFields,
  onChoose,
  expandedIds,
  onToggleExpanded,
  onImport,
  onSkip,
  canSkip = false,
  onUndo,
}: Props) {
  if (imported) {
    return (
      <section aria-label="取り込み結果" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm leading-relaxed text-foreground">
            GitHub での変更を本文に取り込みました。
          </p>
          {undoAvailable ? (
            <Button
              className="border-muted-foreground-strong"
              onClick={onUndo}
              type="button"
              variant="outline"
            >
              元に戻す
            </Button>
          ) : null}
        </div>
      </section>
    )
  }

  if (checking) {
    return (
      <p
        className="text-sm leading-relaxed text-muted-foreground-strong"
        role="status"
      >
        公開先と本文を比べています…
      </p>
    )
  }

  const githubDiffLines = getChangeDiffLines(
    changes.filter((change) => !change.conflict),
    frontmatterFields,
  )
  const bodyDiffLines = getChangeDiffLines(
    bodyChanges.filter((change) => !change.conflict),
    frontmatterFields,
    true,
  )
  const conflicts = changes.filter((change) => change.conflict)
  const unresolvedCount = conflicts.filter(
    (change) => choices[change.id] === undefined,
  ).length

  return (
    <section aria-label="公開先からの変更" className="flex flex-col gap-5">
      <ImportSummary
        bodyChanged={bodyChanged}
        contentOpen={contentOpen}
        onContentOpenChange={onContentOpenChange}
        publishedArticle={publishedArticle}
        pull={pull}
      />
      {githubDiffLines.length > 0 ? (
        <ArticlePublishDiffView
          lines={githubDiffLines}
          title="GitHub での変更"
        />
      ) : null}
      {bodyDiffLines.length > 0 ? (
        <ArticlePublishDiffView lines={bodyDiffLines} title="本文での変更" />
      ) : null}
      {conflicts.length > 0 ? (
        <div className="flex flex-col gap-4">
          <p className="text-xs leading-relaxed text-muted-foreground-strong">
            同じ所の変更が {String(conflicts.length)}{' '}
            件あります。残す方を選んでください。
          </p>
          {conflicts.map((change) => (
            <ChoiceGroup
              change={change}
              choice={choices[change.id]}
              expandedIds={expandedIds}
              frontmatterFields={frontmatterFields}
              key={change.id}
              onChoose={onChoose}
              onToggleExpanded={onToggleExpanded}
              showLabel={conflicts.length > 1}
            />
          ))}
        </div>
      ) : null}
      <div className="flex flex-col gap-3 md:flex-row">
        <Button
          className="h-12 w-full md:h-9 md:w-auto"
          disabled={!canImport}
          onClick={onImport}
          type="button"
          variant="solid"
        >
          本文に取り込む
        </Button>
        {onSkip === undefined ? null : (
          <Button
            className="h-12 w-full border-muted-foreground-strong md:h-9 md:w-auto"
            disabled={!canSkip}
            onClick={onSkip}
            type="button"
            variant="outline"
          >
            {getArticlePublishActionLabel(
              skipAction === 'update' ? 'PR' : undefined,
              true,
            )}
          </Button>
        )}
      </div>
      {unresolvedCount > 0 || showSkipWarning ? (
        <p className="text-sm leading-relaxed text-muted-foreground-strong">
          {unresolvedCount > 0
            ? `あと ${String(unresolvedCount)} 件選ぶと、取り込めます。`
            : null}
          {showSkipWarning ? (
            <>
              {bodyChanged
                ? publishedArticle
                  ? '取り込むと、どちらの変更も残ります。'
                  : '取り込むと、ほかの変更はどちらも残ります。'
                : null}
              {skipAction === 'update'
                ? '取り込まずに更新すると、GitHub での変更は PR から消えます。'
                : '取り込まずに公開すると、GitHub での変更は消えます。'}
            </>
          ) : null}
        </p>
      ) : null}
    </section>
  )
}
