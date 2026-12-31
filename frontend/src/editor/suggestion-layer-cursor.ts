import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'

import type { MarkdownSyntaxNode } from '#editor/markdown-block-widget-utils'
import { pairImageGrids } from '#markdown/image-grid-pairs'
import { parseMdxComponentTag } from '#markdown/mdx-component-tag'

type BlockRange = Readonly<{ from: number; to: number }>

function blockRanges(
  state: EditorState,
  tree = syntaxTree(state),
): BlockRange[] {
  const ranges: BlockRange[] = []
  const imageGridTags: Array<{ from: number; source: string; to: number }> = []
  const images: MarkdownSyntaxNode[] = []
  const markdown = state.doc.toString()
  const cursor = tree.cursor()

  while (cursor.next()) {
    const node: MarkdownSyntaxNode = cursor.node
    if (node.name === 'Table' || node.name === 'FencedCode') {
      ranges.push({ from: node.from, to: node.to })
      continue
    }

    if (node.name === 'Image') {
      ranges.push({ from: node.from, to: state.doc.lineAt(node.to).to })
      images.push(node)
      continue
    }

    if (node.name !== 'MdxComponentTag') continue
    const source = state.doc.sliceString(node.from, node.to)
    const tag = parseMdxComponentTag(source)
    if (tag?.name === 'ImageGrid') {
      imageGridTags.push({ from: node.from, source, to: node.to })
    } else if (tag?.name === 'CardLink' || tag?.name === 'SpeakerDeck') {
      ranges.push({ from: node.from, to: node.to })
    }
  }

  ranges.push(
    ...pairImageGrids(markdown, imageGridTags, images).map(
      ({ range }) => range,
    ),
  )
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
