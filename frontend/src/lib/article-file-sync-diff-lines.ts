import { Chunk } from '@codemirror/merge'
import { EditorState } from '@codemirror/state'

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

  for (const chunk of Chunk.build(originalDoc, modifiedDoc)) {
    if (chunk.toA > chunk.fromA) {
      const firstLine = originalDoc.lineAt(chunk.fromA).number
      const lastLine = originalDoc.lineAt(chunk.endA).number
      for (
        let lineNumber = firstLine;
        lineNumber <= lastLine;
        lineNumber += 1
      ) {
        lines.push({
          kind: 'removed',
          text: originalDoc.line(lineNumber).text,
        })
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
        lines.push({
          kind: 'added',
          text: modifiedDoc.line(lineNumber).text,
        })
      }
    }
  }

  return lines
}
