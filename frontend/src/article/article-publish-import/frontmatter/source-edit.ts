type YamlPair = { key: unknown; value: unknown }
type SourceField = {
  pair: YamlPair
  source: string
  includesDocumentCommentBefore: boolean
  includesDocumentCommentAfter: boolean
}
export type SourceEdit = { start: number; end: number; replacement: string }

export function nodeRange(node: unknown): [number, number, number] | undefined {
  if (typeof node !== 'object' || node === null || !('range' in node))
    return undefined
  const range: unknown = Reflect.get(node, 'range')
  return isRangeTriple(range) ? range : undefined
}

function isRangeTriple(value: unknown): value is [number, number, number] {
  if (!Array.isArray(value) || value.length !== 3) return false
  const start: unknown = value.at(0)
  const valueEnd: unknown = value.at(1)
  const nodeEnd: unknown = value.at(2)
  return (
    typeof start === 'number' &&
    typeof valueEnd === 'number' &&
    typeof nodeEnd === 'number'
  )
}

function pairRange(pair: YamlPair, source: string) {
  const keyRange = nodeRange(pair.key)
  if (keyRange === undefined) return undefined
  const valueRange = nodeRange(pair.value)
  if (valueRange !== undefined) {
    return { start: valueRange[0], end: valueRange[2] }
  }
  const colon = source.indexOf(':', keyRange[1])
  const lineEnd = source.indexOf('\n', keyRange[1])
  if (colon === -1 || (lineEnd !== -1 && colon > lineEnd)) return undefined
  return {
    start: colon + 1,
    end: lineEnd === -1 ? source.length : lineEnd,
  }
}

function lineStart(source: string, offset: number): number {
  return source.lastIndexOf('\n', offset - 1) + 1
}

function lineEnd(source: string, offset: number): number {
  if (offset > 0 && source[offset - 1] === '\n') return offset
  const nextLine = source.indexOf('\n', offset)
  return nextLine === -1 ? source.length : nextLine + 1
}

function fieldSourceRange(
  pair: YamlPair,
  source: string,
  includesDocumentCommentBefore = false,
  includesDocumentCommentAfter = false,
) {
  const keyStart = nodeRange(pair.key)?.[0]
  const range = pairRange(pair, source)
  if (keyStart === undefined || range === undefined) return undefined
  let start = lineStart(source, keyStart)
  const key = pair.key
  const hasCommentsBefore =
    typeof key === 'object' &&
    key !== null &&
    'commentBefore' in key &&
    typeof key.commentBefore === 'string'
  if (hasCommentsBefore || includesDocumentCommentBefore) {
    let includedComment = false
    while (start > 0) {
      const previousLineEnd = start - 1
      const previousLineStart = lineStart(source, previousLineEnd)
      const previousLine = source.slice(previousLineStart, previousLineEnd)
      if (includesDocumentCommentBefore && previousLine.trim() === '') {
        start = previousLineStart
        continue
      }
      if (/^[ \t]*#/u.test(previousLine)) {
        includedComment = true
        start = previousLineStart
        continue
      }
      if (includedComment && previousLine.trim() === '') {
        start = previousLineStart
        continue
      }
      break
    }
  }
  return {
    start,
    end: includesDocumentCommentAfter
      ? source.length
      : lineEnd(source, range.end),
  }
}

function preserveGithubLineEnding(
  githubField: string,
  replacement: string,
): string {
  const githubLineEnding = githubField.match(/\r?\n$/u)?.[0]
  return githubLineEnding === undefined || /\r?\n$/u.test(replacement)
    ? replacement
    : `${replacement}${githubLineEnding}`
}

export function replaceField(
  githubSource: string,
  githubEntry: SourceField,
  bodyEntry: SourceField,
): SourceEdit | undefined {
  const githubRange = fieldSourceRange(
    githubEntry.pair,
    githubSource,
    githubEntry.includesDocumentCommentBefore,
    githubEntry.includesDocumentCommentAfter,
  )
  const bodyRange = fieldSourceRange(
    bodyEntry.pair,
    bodyEntry.source,
    bodyEntry.includesDocumentCommentBefore,
    bodyEntry.includesDocumentCommentAfter,
  )
  if (githubRange === undefined || bodyRange === undefined) return undefined
  const githubField = githubSource.slice(githubRange.start, githubRange.end)
  const bodyField = bodyEntry.source.slice(bodyRange.start, bodyRange.end)
  return {
    start: githubRange.start,
    end: githubRange.end,
    replacement: preserveGithubLineEnding(githubField, bodyField),
  }
}

export function replaceFieldKeepingGithubValue(
  githubSource: string,
  githubEntry: SourceField,
  bodyEntry: SourceField,
): SourceEdit | undefined {
  const githubRange = fieldSourceRange(
    githubEntry.pair,
    githubSource,
    githubEntry.includesDocumentCommentBefore,
    githubEntry.includesDocumentCommentAfter,
  )
  const bodyRange = fieldSourceRange(
    bodyEntry.pair,
    bodyEntry.source,
    bodyEntry.includesDocumentCommentBefore,
    bodyEntry.includesDocumentCommentAfter,
  )
  const githubValueRange = nodeRange(githubEntry.pair.value)
  const bodyValueRange = nodeRange(bodyEntry.pair.value)
  if (
    githubRange === undefined ||
    bodyRange === undefined ||
    githubValueRange === undefined ||
    bodyValueRange === undefined
  )
    return undefined

  const githubField = githubSource.slice(githubRange.start, githubRange.end)
  const bodyField = bodyEntry.source.slice(bodyRange.start, bodyRange.end)
  const bodyValueStart = bodyValueRange[0] - bodyRange.start
  const bodyValueEnd = bodyValueRange[1] - bodyRange.start
  const githubValue = githubSource.slice(
    githubValueRange[0],
    githubValueRange[1],
  )
  const replacementWithoutLineEnding =
    bodyField.slice(0, bodyValueStart) +
    githubValue +
    bodyField.slice(bodyValueEnd)
  return {
    start: githubRange.start,
    end: githubRange.end,
    replacement: preserveGithubLineEnding(
      githubField,
      replacementWithoutLineEnding,
    ),
  }
}

export function deleteField(
  source: string,
  entry: SourceField,
): SourceEdit | undefined {
  const range = fieldSourceRange(
    entry.pair,
    source,
    entry.includesDocumentCommentBefore,
    entry.includesDocumentCommentAfter,
  )
  if (range === undefined) return undefined
  return { ...range, replacement: '' }
}

export function fieldSource(entry: SourceField): string | undefined {
  const range = fieldSourceRange(
    entry.pair,
    entry.source,
    entry.includesDocumentCommentBefore,
    entry.includesDocumentCommentAfter,
  )
  return range === undefined
    ? undefined
    : entry.source.slice(range.start, range.end)
}

export function applyEdits(source: string, edits: SourceEdit[]): string {
  return edits
    .sort((left, right) => right.start - left.start)
    .reduce(
      (current, edit) =>
        `${current.slice(0, edit.start)}${edit.replacement}${current.slice(edit.end)}`,
      source,
    )
}
