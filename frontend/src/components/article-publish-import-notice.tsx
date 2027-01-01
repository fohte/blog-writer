import { Button } from '@fohte/ui/button'
import { parseDocument } from 'yaml'

import type {
  ArticlePublishImportChange,
  ArticlePublishImportChoice,
} from '#article/article-publish-import'
import type { ExportDestination } from '#lib/article-export-api'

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

function countLines(value: string) {
  return value === '消しました' ? 0 : value.split('\n').length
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

function Value({
  value,
  expanded,
  fieldType,
}: {
  value: string
  expanded: boolean
  fieldType?: Props['frontmatterFields'][number]['type'] | undefined
}) {
  const document = fieldType === 'list' ? parseDocument(value) : undefined
  const listValue: unknown =
    document?.errors.length === 0 ? document.toJSON() : undefined
  if (isStringArray(listValue)) {
    return (
      <span className="flex flex-wrap gap-1.5 py-0.5">
        {listValue.map((item, index) => (
          <span
            className="bg-muted px-2 py-1 text-xs leading-none text-foreground"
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
      className={`${expanded ? '' : 'line-clamp-6'} whitespace-pre-wrap break-words text-sm leading-relaxed ${value === '消しました' ? 'text-muted-foreground-strong' : ''}`}
    >
      {value}
    </span>
  )
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.every((item: unknown) => typeof item === 'string')
  )
}

function ExpandControl({
  id,
  value,
  expanded,
  onToggle,
  fieldType,
}: {
  id: string
  value: string
  expanded: boolean
  onToggle: (id: string) => void
  fieldType?: Props['frontmatterFields'][number]['type'] | undefined
}) {
  const remainingLines = countLines(value) - 6
  if (remainingLines < 1 || fieldType === 'list') return null
  return (
    <button
      aria-expanded={expanded}
      className="mt-2 self-start text-xs text-muted-foreground-strong underline underline-offset-4"
      onClick={() => {
        onToggle(id)
      }}
      type="button"
    >
      残りの {String(remainingLines)} 行を見る
    </button>
  )
}

function DiffSection({
  title,
  changes,
  addedLines,
  removedLines,
  frontmatterFields,
}: {
  title: string
  changes: ArticlePublishImportChange[]
  addedLines: number
  removedLines: number
  frontmatterFields: Props['frontmatterFields']
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label={title}>
      <div className="flex items-baseline gap-3 text-xs text-muted-foreground-strong">
        <h3 className="font-normal">{title}</h3>
        <span className="font-mono text-xs">
          <span className="text-green-400">+{String(addedLines)}</span>{' '}
          <span className="text-red-400">−{String(removedLines)}</span>
        </span>
      </div>
      <div className="flex min-w-0 flex-col bg-card py-2 font-mono text-xs leading-relaxed">
        {changes.map((change) => {
          const fieldType = getFieldType(change, frontmatterFields)
          return (
            <div className="flex min-w-0 flex-col" key={change.id}>
              {changes.length > 1 ? (
                <h4 className="px-3 pb-1 text-xs text-muted-foreground-strong">
                  {change.label}
                </h4>
              ) : null}
              {change.githubValue === '消しました' ? null : (
                <div className="flex min-w-0 gap-1 bg-red-400/12 px-3 text-red-400">
                  <span aria-hidden="true" className="shrink-0">
                    -
                  </span>
                  <span className="min-w-0 whitespace-pre-wrap break-all">
                    <Value
                      expanded
                      fieldType={fieldType}
                      value={change.bodyValue}
                    />
                  </span>
                </div>
              )}
              {change.bodyValue === '消しました' ? null : (
                <div className="flex min-w-0 gap-1 bg-green-400/12 px-3 text-green-400">
                  <span aria-hidden="true" className="shrink-0">
                    +
                  </span>
                  <span className="min-w-0 whitespace-pre-wrap break-all">
                    <Value
                      expanded
                      fieldType={fieldType}
                      value={change.githubValue}
                    />
                  </span>
                </div>
              )}
              {change.githubValue === '消しました' ||
              change.bodyValue === '消しました' ? (
                <div className="px-3 text-muted-foreground-strong">
                  消しました
                </div>
              ) : null}
            </div>
          )
        })}
      </div>
    </section>
  )
}

function ChoiceGroup({
  change,
  choice,
  expandedIds,
  frontmatterFields,
  onChoose,
  onToggleExpanded,
}: {
  change: ArticlePublishImportChange
  choice: ArticlePublishImportChoice | undefined
  expandedIds: string[]
  frontmatterFields: Props['frontmatterFields']
  onChoose: Props['onChoose']
  onToggleExpanded: Props['onToggleExpanded']
}) {
  const fieldType = getFieldType(change, frontmatterFields)
  return (
    <div
      aria-label={`${change.label} の残す方`}
      className="flex min-w-0 flex-col gap-2"
      role="radiogroup"
    >
      <h4 className="text-sm font-bold">{change.label}</h4>
      {(['github', 'body'] as const).map((side) => {
        const id = `${change.id}:${side}`
        const value = side === 'github' ? change.githubValue : change.bodyValue
        const expanded = expandedIds.includes(id)
        const selected = choice === side
        return (
          <div className="flex flex-col" key={side}>
            <button
              aria-checked={selected}
              aria-label={
                side === 'github' ? 'GitHub の内容を残す' : '本文の内容を残す'
              }
              className={`flex w-full items-baseline gap-3 border px-3.5 py-2.5 text-left text-sm leading-relaxed ${selected ? 'border-foreground bg-card text-foreground' : 'border-border text-muted-foreground-strong'}`}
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
                  value={value}
                />
              </span>
            </button>
            <ExpandControl
              expanded={expanded}
              fieldType={fieldType}
              id={id}
              onToggle={onToggleExpanded}
              value={value}
            />
          </div>
        )
      })}
    </div>
  )
}

function ImportSummary({
  bodyChanged,
  pull,
  publishedArticle,
}: {
  bodyChanged: boolean
  pull?: Pull | undefined
  publishedArticle: boolean
}) {
  return (
    <p className="text-sm leading-relaxed text-foreground">
      <span className="mr-2 font-mono text-destructive">!</span>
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
      {pull === undefined ? null : (
        <a
          className="whitespace-nowrap text-muted-foreground-strong underline underline-offset-4"
          href={pull.url}
          rel="noreferrer"
          target="_blank"
        >
          内容を見る
        </a>
      )}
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
            <Button onClick={onUndo} type="button" variant="outline">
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

  const addedLines = changes.reduce(
    (count, change) => count + countLines(change.githubValue),
    0,
  )
  const removedLines = changes.reduce(
    (count, change) => count + countLines(change.bodyValue),
    0,
  )
  const bodyAddedLines = bodyChanges.reduce(
    (count, change) => count + countLines(change.bodyValue),
    0,
  )
  const bodyRemovedLines = bodyChanges.reduce(
    (count, change) => count + countLines(change.githubValue),
    0,
  )
  const conflicts = changes.filter((change) => change.conflict)

  return (
    <section aria-label="公開先からの変更" className="flex flex-col gap-5">
      <ImportSummary
        bodyChanged={bodyChanged}
        publishedArticle={publishedArticle}
        pull={pull}
      />
      <DiffSection
        addedLines={addedLines}
        changes={changes}
        frontmatterFields={frontmatterFields}
        removedLines={removedLines}
        title="GitHub での変更"
      />
      {bodyChanged ? (
        <DiffSection
          addedLines={bodyAddedLines}
          changes={bodyChanges}
          frontmatterFields={frontmatterFields}
          removedLines={bodyRemovedLines}
          title="本文での変更"
        />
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
            className="h-12 w-full md:h-9 md:w-auto"
            disabled={!canSkip}
            onClick={onSkip}
            type="button"
            variant="outline"
          >
            {skipAction === 'update'
              ? '取り込まずに PR を更新'
              : '取り込まずに PR を作成'}
          </Button>
        )}
      </div>
      {showSkipWarning ? (
        <p className="text-sm leading-relaxed text-muted-foreground-strong">
          {bodyChanged ? '取り込むと、ほかの変更はどちらも残ります。' : null}{' '}
          {skipAction === 'update'
            ? '取り込まずに更新すると、GitHub での変更は PR から消えます。'
            : '取り込まずに公開すると、GitHub での変更は消えます。'}
        </p>
      ) : null}
    </section>
  )
}
