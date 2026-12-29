import { flattenHeadingTreeWithDepth } from '#article/index'
import type { Heading } from '#article/types'

export type FlatHeading = ReturnType<typeof flattenHeadingTreeWithDepth>[number]

export type OutlineDropTarget =
  | { kind: 'move'; from: number; placement: 'before' | 'after' | 'child' }
  | { kind: 'memo-heading'; from: number }
  | { kind: 'memo-gap'; beforeFrom?: number }
  | { kind: 'block-gap'; beforeFrom?: number }

export function blockFrom(source: { data: Record<string, unknown> }) {
  return source.data['kind'] === 'block' &&
    typeof source.data['from'] === 'number'
    ? source.data['from']
    : undefined
}

export function outlineIndent(depth: number): string {
  return `${String(0.5 + depth * 1.25)}rem`
}

export function sectionEnd(
  headings: FlatHeading[],
  from: number,
  bodyLength: number,
) {
  const index = headings.findIndex(({ heading }) => heading.from === from)
  const current = headings[index]?.heading
  if (!current) return bodyLength
  return (
    headings
      .slice(index + 1)
      .find(({ heading }) => heading.level <= current.level)?.heading.from ??
    bodyLength
  )
}

export function siblingHeading(
  headings: FlatHeading[],
  from: number,
  direction: 'previous' | 'next',
): Heading | undefined {
  const index = headings.findIndex(({ heading }) => heading.from === from)
  const current = headings[index]
  if (!current) return undefined
  const step = direction === 'previous' ? -1 : 1
  for (
    let candidateIndex = index + step;
    candidateIndex >= 0;
    candidateIndex += step
  ) {
    const candidate = headings[candidateIndex]
    if (!candidate || candidate.depth < current.depth) return undefined
    if (candidate.depth === current.depth) return candidate.heading
  }
  return undefined
}
