import { EditorState } from '@codemirror/state'

import { getDiffLineRanges } from '#lib/diff-line-ranges'

/** Splits and chunks the text the way the merge view does, so the totals match the diff on screen. */
export function countDiffLines(original: string, modified: string) {
  const a = EditorState.create({ doc: original }).doc
  const b = EditorState.create({ doc: modified }).doc
  const counts = { added: 0, removed: 0 }
  for (const { kind, fromLine, toLine } of getDiffLineRanges(a, b)) {
    counts[kind] += toLine - fromLine + 1
  }
  return counts
}
