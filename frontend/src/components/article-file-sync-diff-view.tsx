import { Chunk } from '@codemirror/merge'
import { EditorState } from '@codemirror/state'

type ChangedLine = {
  kind: 'removed' | 'added'
  text: string
}

type ArticleFileSyncDiffViewProps = {
  original: string
  modified: string
}

function readChangedLines(original: string, modified: string) {
  const originalDoc = EditorState.create({ doc: original }).doc
  const modifiedDoc = EditorState.create({ doc: modified }).doc
  const lines: ChangedLine[] = []

  for (const chunk of Chunk.build(originalDoc, modifiedDoc)) {
    if (chunk.toA > chunk.fromA) {
      const firstLine = originalDoc.lineAt(chunk.fromA).number
      const lastLine = originalDoc.lineAt(chunk.endA).number
      for (
        let lineNumber = firstLine;
        lineNumber <= lastLine;
        lineNumber += 1
      ) {
        lines.push({ kind: 'removed', text: originalDoc.line(lineNumber).text })
      }
    }
    if (chunk.toB > chunk.fromB) {
      const firstLine = modifiedDoc.lineAt(chunk.fromB).number
      const lastLine = modifiedDoc.lineAt(chunk.endB).number
      for (
        let lineNumber = firstLine;
        lineNumber <= lastLine;
        lineNumber += 1
      ) {
        lines.push({ kind: 'added', text: modifiedDoc.line(lineNumber).text })
      }
    }
  }

  return lines
}

export function ArticleFileSyncDiffView({
  original,
  modified,
}: ArticleFileSyncDiffViewProps) {
  const changedLines = readChangedLines(original, modified)

  return (
    <section
      aria-label="ファイルの差分"
      className="flex min-w-0 flex-col gap-1.5"
      role="region"
    >
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <h2 className="shrink-0 text-xs font-medium text-muted-foreground-strong">
          ファイルとの差分
        </h2>
        <p className="article-file-sync-diff-legend font-mono whitespace-pre-wrap text-muted-foreground-strong">
          <span>- ファイルの内容</span>
          {'   '}
          <span>+ アプリの本文</span>
        </p>
      </div>
      <div className="overflow-hidden border border-border bg-background font-mono text-xs leading-5">
        {changedLines.map(({ kind, text }, index) => (
          <div
            className={`flex min-w-0 gap-1 px-2 ${kind === 'removed' ? 'text-muted-foreground-strong' : 'bg-surface-strong'}`}
            key={`${kind}-${String(index)}`}
          >
            <span aria-hidden="true" className="shrink-0">
              {kind === 'removed' ? '-' : '+'}
            </span>
            <span className="min-w-0 whitespace-pre-wrap break-all">
              {text}
            </span>
          </div>
        ))}
      </div>
    </section>
  )
}
