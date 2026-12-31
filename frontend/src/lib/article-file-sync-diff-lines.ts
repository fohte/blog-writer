import { EditorState } from '@codemirror/state'

import { getDiffLineRanges } from '#lib/diff-line-ranges'

export type ArticleFileSyncChangedLine = {
  kind: 'removed' | 'added'
  text: string
}

export function getArticleFileSyncChangedLines(
  original: string,
  modified: string,
): ArticleFileSyncChangedLine[] {
  const originalDoc = EditorState.create({ doc: `${original}\n` }).doc
  const modifiedDoc = EditorState.create({ doc: `${modified}\n` }).doc
  const lines: ArticleFileSyncChangedLine[] = []

  for (const { kind, fromLine, toLine } of getDiffLineRanges(
    originalDoc,
    modifiedDoc,
  )) {
    const document = kind === 'removed' ? originalDoc : modifiedDoc
    for (let lineNumber = fromLine; lineNumber <= toLine; lineNumber += 1) {
      lines.push({ kind, text: document.line(lineNumber).text })
    }
  }

  return lines
}
