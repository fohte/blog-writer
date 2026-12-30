import type {
  BlockContext,
  BlockParser,
  InlineParser,
  LeafBlock,
  LeafBlockParser,
  Line,
  MarkdownExtension,
} from '@lezer/markdown'

import {
  componentTagEnd,
  isStandaloneComponentTag,
} from '#markdown/mdx-component-tag'

const componentTagStartPattern = /^<CardLink(?=$|\s|\/?>)/u

function isIncompleteComponentTag(source: string): boolean {
  return (
    componentTagStartPattern.test(source) && componentTagEnd(source) === null
  )
}

class MultilineComponentTagParser implements LeafBlockParser {
  nextLine(context: BlockContext, line: Line, leaf: LeafBlock): boolean {
    const source = `${leaf.content}\n${line.text}`
    const end = componentTagEnd(source)
    if (end === null || source.slice(end + 1).trim().length > 0) return false
    context.nextLine()
    context.addLeafElement(
      leaf,
      context.elt('MdxComponentTag', leaf.start, leaf.start + source.length),
    )
    return true
  }

  finish(): boolean {
    return false
  }
}

const componentTagBlockParser: BlockParser = {
  name: 'MdxComponentTag',
  before: 'HTMLBlock',
  endLeaf(_context, line) {
    const source = line.text.slice(line.pos)
    return isStandaloneComponentTag(source) || isIncompleteComponentTag(source)
  },
  parse(context, line) {
    const source = line.text.slice(line.pos)
    if (!isStandaloneComponentTag(source)) return false

    const from = context.lineStart + line.pos
    const to = context.lineStart + line.text.length
    context.nextLine()
    context.addElement(context.elt('MdxComponentTag', from, to))
    return true
  },
  leaf(_context, leaf) {
    return isIncompleteComponentTag(leaf.content)
      ? new MultilineComponentTagParser()
      : null
  },
}

const kbdInlineParser: InlineParser = {
  name: 'MdxKbd',
  before: 'HTMLTag',
  parse(context, next, position) {
    if (next !== 60) return -1

    const source = context.slice(position, context.end)
    const match = /^<Kbd>([^\r\n]*?)<\/Kbd>/u.exec(source)
    if (!match) return -1

    const contentFrom = position + '<Kbd>'.length
    const contentTo = contentFrom + (match[1]?.length ?? 0)
    const to = position + match[0].length
    return context.addElement(
      context.elt('MdxKbd', position, to, [
        context.elt('MdxKbdContent', contentFrom, contentTo),
      ]),
    )
  },
}

export const mdxMarkdownExtension: MarkdownExtension = {
  defineNodes: [
    { name: 'MdxComponentTag', block: true },
    'MdxKbd',
    'MdxKbdContent',
  ],
  parseBlock: [componentTagBlockParser],
  parseInline: [kbdInlineParser],
}
