import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'

import {
  collectBlockWidgetExclusions,
  isBlockWidgetExcluded,
} from '#editor/markdown-block-widget-exclusions'
import {
  hasMarkdownTablePreview,
  imageData,
  type MarkdownSyntaxNode,
  mermaidCodeText,
} from '#editor/markdown-block-widget-utils'
import { mdxBlockPreview } from '#editor/mdx-block-widgets'
import { analyzeImageGrids } from '#markdown/image-grid-pairs'

type BlockRange = Readonly<{ from: number; to: number }>

function blockRanges(
  state: EditorState,
  tree: ReturnType<typeof syntaxTree>,
): BlockRange[] {
  const ranges: BlockRange[] = []
  const tags: MarkdownSyntaxNode[] = []
  const images: MarkdownSyntaxNode[] = []
  const exclusions = collectBlockWidgetExclusions(state)
  const markdown = state.doc.toString()
  const cursor = tree.cursor()

  while (cursor.next()) {
    const node: MarkdownSyntaxNode = cursor.node
    if (node.name === 'Table' && hasMarkdownTablePreview(node)) {
      const range = { from: node.from, to: node.to }
      if (!isBlockWidgetExcluded(range, exclusions)) ranges.push(range)
      continue
    }

    if (node.name === 'Image') {
      images.push(node)
      continue
    }

    if (node.name === 'FencedCode' && mermaidCodeText(state, node)) {
      const range = { from: node.from, to: node.to }
      if (!isBlockWidgetExcluded(range, exclusions)) ranges.push(range)
    }
    if (node.name === 'MdxComponentTag') tags.push(node)
  }

  const tagSources = tags.map((node) => ({
    from: node.from,
    to: node.to,
    source: markdown.slice(node.from, node.to),
    node,
  }))
  const grids = analyzeImageGrids(markdown, tagSources, images)
  const imageGridRanges = grids.map(({ range }) => range)

  for (const grid of grids) {
    const imageExclusions = exclusions.filter(
      (excluded) =>
        !grid.images.some(
          (image) => excluded.from === image.from && excluded.to === image.to,
        ),
    )
    if (
      grid.renderable &&
      !isBlockWidgetExcluded(grid.range, imageExclusions)
    ) {
      ranges.push(grid.range)
    }
  }
  for (const node of images) {
    const image = imageData(state, node)
    const range = image ? { from: image.from, to: image.to } : null
    if (
      range &&
      !isBlockWidgetExcluded(range, exclusions) &&
      !imageGridRanges.some(
        (grid) => range.from > grid.from && range.to < grid.to,
      )
    ) {
      ranges.push(range)
    }
  }
  for (const node of tags) {
    const insideImageGrid = imageGridRanges.some(
      (grid) => node.from >= grid.from && node.to <= grid.to,
    )
    const range = { from: node.from, to: node.to }
    if (
      !insideImageGrid &&
      !isBlockWidgetExcluded(range, exclusions) &&
      mdxBlockPreview(state, node)
    ) {
      ranges.push(range)
    }
  }

  return ranges
}

function blankLineAfter(state: EditorState, range: BlockRange): number | null {
  const lastLine = state.doc.lineAt(Math.max(range.from, range.to - 1))
  if (lastLine.number === state.doc.lines) return null
  const nextLine = state.doc.line(lastLine.number + 1)
  return nextLine.text === '' ? nextLine.from : null
}

function blankLineBefore(state: EditorState, range: BlockRange): number | null {
  const firstLine = state.doc.lineAt(range.from)
  if (firstLine.number === 1) return null
  const previousLine = state.doc.line(firstLine.number - 1)
  return previousLine.text === '' ? previousLine.from : null
}

export function acceptedSuggestionCursor(
  state: EditorState,
  position: number,
): number {
  const parsedTree = ensureSyntaxTree(state, state.doc.length, 100)
  const ranges = blockRanges(state, parsedTree ?? syntaxTree(state))
  const touchingRanges = ranges.filter(
    ({ from, to }) => position >= from && position <= to,
  )

  for (const range of touchingRanges) {
    const after = blankLineAfter(state, range)
    if (after !== null) return after
  }
  for (const range of touchingRanges) {
    const before = blankLineBefore(state, range)
    if (before !== null) return before
  }

  return position
}
