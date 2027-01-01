import { Button } from '@fohte/ui/button'

import type {
  ArticlePublishImportChange,
  ArticlePublishImportChoice,
} from '#article/article-publish-import'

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
  onChoose: (id: string, choice: ArticlePublishImportChoice) => void
  expandedIds: string[]
  onToggleExpanded: (id: string) => void
  onImport: () => void
  onUndo: () => void
}

function Value({ value, expanded }: { value: string; expanded: boolean }) {
  return (
    <p
      className={`${expanded ? '' : 'line-clamp-6'} whitespace-pre-wrap break-words text-sm leading-relaxed`}
    >
      {value}
    </p>
  )
}

function ExpandControl({
  id,
  value,
  expanded,
  onToggle,
}: {
  id: string
  value: string
  expanded: boolean
  onToggle: (id: string) => void
}) {
  const remainingLines = value.split('\n').length - 6
  if (remainingLines < 1) return null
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
  onChoose,
  expandedIds,
  onToggleExpanded,
  onImport,
  onUndo,
}: Props) {
  const addedLines = changes.reduce(
    (count, change) => count + change.githubValue.split('\n').length,
    0,
  )
  const removedLines = changes.reduce(
    (count, change) => count + change.bodyValue.split('\n').length,
    0,
  )
  const bodyAddedLines = bodyChanges.reduce(
    (count, change) => count + change.bodyValue.split('\n').length,
    0,
  )
  const bodyRemovedLines = bodyChanges.reduce(
    (count, change) => count + change.githubValue.split('\n').length,
    0,
  )
  const conflictCount = changes.filter((change) => change.conflict).length
  if (imported) {
    return (
      <section aria-label="取り込み結果" className="flex flex-col gap-3">
        <p className="text-sm leading-relaxed text-muted-foreground-strong">
          GitHub での変更を本文に取り込みました。
        </p>
        {bodyChanged ? (
          <p className="text-sm leading-relaxed text-muted-foreground-strong">
            本文での変更は残っています。
          </p>
        ) : null}
        {undoAvailable ? (
          <Button onClick={onUndo} type="button" variant="outline">
            元に戻す
          </Button>
        ) : null}
      </section>
    )
  }

  if (checking) {
    return (
      <p
        className="text-sm leading-relaxed text-muted-foreground-strong"
        role="status"
      >
        公開先の変更を調べています…
      </p>
    )
  }

  return (
    <section aria-label="公開先からの変更" className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline gap-3 text-sm">
          <h3 className="font-bold">GitHub での変更</h3>
          <span className="font-mono text-xs">
            <span className="text-green-400">+{String(addedLines)}</span>{' '}
            <span className="text-red-400">−{String(removedLines)}</span>
          </span>
        </div>
        {conflictCount > 0 ? (
          <p className="text-xs leading-relaxed text-muted-foreground-strong">
            同じ所の変更が {String(conflictCount)}{' '}
            件あります。残す方を選んでください。
          </p>
        ) : null}
        <div className="flex flex-col gap-3">
          {changes.map((change) => (
            <article
              className="flex min-w-0 flex-col gap-2 border-l-2 border-border pl-3"
              key={change.id}
            >
              <h4 className="text-xs font-bold text-muted-foreground-strong">
                {change.label}
              </h4>
              {!change.conflict ? (
                <div className="bg-card py-2 font-mono text-xs leading-relaxed">
                  <div className="flex min-w-0 gap-1 bg-red-400/12 px-3 text-red-400">
                    <span aria-hidden="true" className="shrink-0">
                      -
                    </span>
                    <span className="min-w-0 whitespace-pre-wrap break-all">
                      {change.bodyValue}
                    </span>
                  </div>
                  <div className="flex min-w-0 gap-1 bg-green-400/12 px-3 text-green-400">
                    <span aria-hidden="true" className="shrink-0">
                      +
                    </span>
                    <span className="min-w-0 whitespace-pre-wrap break-all">
                      {change.githubValue}
                    </span>
                  </div>
                </div>
              ) : (
                <div
                  className="flex flex-col gap-2"
                  role="radiogroup"
                  aria-label="残す方を選ぶ"
                >
                  {(['github', 'body'] as const).map((choice) => {
                    const id = `${change.id}:${choice}`
                    const value =
                      choice === 'github'
                        ? change.githubValue
                        : change.bodyValue
                    const expanded = expandedIds.includes(id)
                    const selected = choices[change.id] === choice
                    return (
                      <div className="flex flex-col" key={choice}>
                        <button
                          aria-checked={selected}
                          aria-label={
                            choice === 'github'
                              ? 'GitHub の内容を残す'
                              : '本文の内容を残す'
                          }
                          className={`flex w-full items-baseline gap-3 border px-3.5 py-2.5 text-left text-sm leading-relaxed ${selected ? 'border-foreground bg-card' : 'border-border text-muted-foreground-strong'}`}
                          onClick={() => {
                            onChoose(change.id, choice)
                          }}
                          role="radio"
                          type="button"
                        >
                          <span
                            aria-hidden="true"
                            className={`mt-1 size-3.5 shrink-0 rounded-full border ${selected ? 'border-foreground bg-foreground' : 'border-muted-foreground-strong'}`}
                          />
                          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <span className="text-xs text-muted-foreground-strong">
                              {choice === 'github' ? 'GitHub' : '本文'}
                            </span>
                            <Value expanded={expanded} value={value} />
                          </span>
                        </button>
                        <ExpandControl
                          expanded={expanded}
                          id={id}
                          onToggle={onToggleExpanded}
                          value={value}
                        />
                      </div>
                    )
                  })}
                </div>
              )}
            </article>
          ))}
        </div>
      </div>

      {bodyChanged ? (
        <section aria-label="本文での変更" className="flex flex-col gap-2">
          <div className="flex items-baseline gap-3 text-sm">
            <h3 className="font-bold">本文での変更</h3>
            <span className="font-mono text-xs">
              <span className="text-green-400">+{String(bodyAddedLines)}</span>{' '}
              <span className="text-red-400">−{String(bodyRemovedLines)}</span>
            </span>
          </div>
          {bodyChanges.map((change) => (
            <article className="flex min-w-0 flex-col gap-2" key={change.id}>
              <h4 className="text-xs font-bold text-muted-foreground-strong">
                {change.label}
              </h4>
              <div className="bg-card py-2 font-mono text-xs leading-relaxed">
                <div className="flex min-w-0 gap-1 bg-red-400/12 px-3 text-red-400">
                  <span aria-hidden="true" className="shrink-0">
                    -
                  </span>
                  <span className="min-w-0 whitespace-pre-wrap break-all">
                    {change.githubValue}
                  </span>
                </div>
                <div className="flex min-w-0 gap-1 bg-green-400/12 px-3 text-green-400">
                  <span aria-hidden="true" className="shrink-0">
                    +
                  </span>
                  <span className="min-w-0 whitespace-pre-wrap break-all">
                    {change.bodyValue}
                  </span>
                </div>
              </div>
            </article>
          ))}
          <p className="text-sm leading-relaxed text-muted-foreground-strong">
            取り込むと、ほかの変更はどちらも残ります。
          </p>
        </section>
      ) : null}
      <Button
        disabled={!canImport}
        onClick={onImport}
        type="button"
        variant="solid"
      >
        本文に取り込む
      </Button>
      {showSkipWarning ? (
        <p className="text-sm leading-relaxed text-muted-foreground-strong">
          {skipAction === 'update'
            ? '取り込まずに更新すると、GitHub での変更は PR から消えます。'
            : '取り込まずに公開すると、GitHub での変更は消えます。'}
        </p>
      ) : null}
    </section>
  )
}
