import { Chunk } from '@codemirror/merge'
import type { Text } from '@codemirror/state'

export type DiffLineRange = {
  kind: 'removed' | 'added'
  fromLine: number
  toLine: number
}

export function getDiffLineRanges(
  original: Text,
  modified: Text,
): DiffLineRange[] {
  const ranges: DiffLineRange[] = []

  for (const chunk of Chunk.build(original, modified)) {
    if (chunk.toA > chunk.fromA) {
      ranges.push({
        kind: 'removed',
        fromLine: original.lineAt(chunk.fromA).number,
        toLine: original.lineAt(chunk.endA).number,
      })
    }
    if (chunk.toB > chunk.fromB) {
      ranges.push({
        kind: 'added',
        fromLine: modified.lineAt(chunk.fromB).number,
        toLine: modified.lineAt(chunk.endB).number,
      })
    }
  }

  return ranges
}
