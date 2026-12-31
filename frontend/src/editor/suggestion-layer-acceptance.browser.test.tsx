import { EditorView } from '@codemirror/view'
import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import * as Y from 'yjs'

import {
  mountMarkdownEditor,
  seedEvidence,
} from '#editor/__tests__/markdown-editor-setup.test'
import { createSuggestionLayer } from '#editor/suggestion-layer'

function findButton(host: HTMLElement, text: string): HTMLButtonElement {
  const button = [...host.querySelectorAll('button')].find((candidate) =>
    candidate.textContent.startsWith(text),
  )
  if (!button) throw new Error(`Could not find the ${text} button`)
  return button
}

function dispatchKey(view: EditorView, key: string, altKey = false): void {
  view.contentDOM.dispatchEvent(
    new KeyboardEvent('keydown', { altKey, bubbles: true, key }),
  )
}

function editorFor(
  source: string,
  from: number,
  to: number,
  replacement: string,
  prepareDoc?: (doc: Y.Doc) => void,
) {
  const layer = createSuggestionLayer()
  const { body, content, history, host } = mountMarkdownEditor(
    source,
    [layer.extension],
    undefined,
    {
      initialSelection: { anchor: from },
      ...(prepareDoc === undefined ? {} : { prepareDoc }),
    },
  )
  const view = content ? EditorView.findFromDOM(content) : null
  if (!view || !content) throw new Error('The Markdown editor did not mount')
  let result: ReturnType<typeof layer.setSuggestions> | undefined
  act(() => {
    result = layer.setSuggestions([{ id: 'suggestion', from, to, replacement }])
  })
  if (!result) throw new Error('Could not set the suggestion')
  if (result.isErr()) throw new Error('Could not set the suggestion')
  act(() => {
    view.dispatch({ selection: { anchor: from } })
  })
  return { body, content, history, host, layer, view }
}

const blockFixtures = [
  { name: 'SpeakerDeck', block: '<SpeakerDeck id="deck123" />' },
  {
    name: 'ImageGrid',
    block: [
      '<ImageGrid>',
      '![First](data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%20width=%271%27%20height=%271%27%3E%3C/svg%3E)',
      '![Second](data:image/svg+xml,%3Csvg%20xmlns=%27http://www.w3.org/2000/svg%27%20width=%271%27%20height=%271%27%3E%3C/svg%3E)',
      '</ImageGrid>',
    ].join('\n'),
  },
  {
    name: 'ImageGrid with an HTML image',
    block: [
      '<ImageGrid>',
      '<img src="/api/images/example.png" alt="Example" />',
      '</ImageGrid>',
    ].join('\n'),
  },
  { name: 'table', block: '| Name | Value |\n| --- | --- |\n| One | Two |' },
  { name: 'image', block: '![Sample](https://example.test/image.png)' },
  {
    name: 'Mermaid diagram',
    block: '```mermaid\ngraph LR\n  First --> Second\n```',
  },
]

describe('suggestion acceptance cursor', () => {
  it.each([
    {
      action: 'button',
      accept: async (host: HTMLElement, view: EditorView) => {
        await userEvent.click(findButton(host, '採用'))
        return view
      },
    },
    {
      action: 'Tab',
      accept: (_host: HTMLElement, view: EditorView) => {
        dispatchKey(view, 'Tab')
        return view
      },
    },
  ])(
    'keeps the CardLink and cursor after paragraph text with $action',
    async ({ accept }) => {
      const card = '<CardLink href="https://example.test/card" />'
      const source = `${card}\n\nOld paragraph.\n\nClosing paragraph.`
      const from = card.length
      const to = from + '\n\nOld paragraph.\n'.length
      const replacement = '\n\nAccepted paragraph.\n'
      const { body, content, history, host, view } = editorFor(
        source,
        from,
        to,
        replacement,
      )

      await vi.waitUntil(() =>
        host.querySelector('[aria-label="提案の操作"] button') !== null
          ? true
          : undefined,
      )
      await accept(host, view)
      const accepted = {
        body: body.toJSON(),
        cursor: view.state.selection.main.head,
        cardCount: content.querySelectorAll('[data-mdx-card-link]').length,
        suggestionCount: host.querySelectorAll('.suggestion-diff').length,
      }
      act(() => {
        history.undo(view)
      })

      const readOutput = () => ({ accepted, afterUndo: body.toJSON() })
      expect(readOutput()).toEqual({
        accepted: {
          body: `${card}\n\nAccepted paragraph.\n\nClosing paragraph.`,
          cursor: from + replacement.length - 1,
          cardCount: 1,
          suggestionCount: 0,
        },
        afterUndo: source,
      })
    },
  )

  it('keeps a CardLink rendered when deleting a suggestion that starts at its line end', () => {
    const card = '<CardLink href="https://example.test/card" />'
    const source = `${card}\n\nRemove this paragraph.\n\nClosing paragraph.`
    const from = card.length
    const to = from + '\n\nRemove this paragraph.'.length
    const { body, content, view } = editorFor(source, from, to, '')

    act(() => {
      dispatchKey(view, 'Tab')
    })

    const readOutput = () => ({
      body: body.toJSON(),
      cursor: view.state.selection.main.head,
      cardCount: content.querySelectorAll('[data-mdx-card-link]').length,
    })
    expect(readOutput()).toEqual({
      body: `${card}\n\nClosing paragraph.`,
      cursor: card.length + 1,
      cardCount: 1,
    })
  })

  it('moves after a blank line when accepted text ends with a CardLink', () => {
    const card = '<CardLink href="https://example.test/card" />'
    const source = 'Old paragraph.\n\nTail paragraph.'
    const from = 0
    const replacement = `Accepted paragraph.\n\n${card}`
    const { body, content, view } = editorFor(
      source,
      from,
      'Old paragraph.'.length,
      replacement,
    )

    act(() => {
      dispatchKey(view, 'Tab')
    })

    const readOutput = () => ({
      body: body.toJSON(),
      cursor: view.state.selection.main.head,
      cardCount: content.querySelectorAll('[data-mdx-card-link]').length,
    })
    expect(readOutput()).toEqual({
      body: `${replacement}\n\nTail paragraph.`,
      cursor: replacement.length + 1,
      cardCount: 1,
    })
  })

  it('keeps the cursor at accepted text end when its replacement uses CRLF', () => {
    const source = 'Old paragraph.\n\nTail paragraph.'
    const replacement = 'Accepted paragraph.\r\n'
    const { body, view } = editorFor(
      source,
      0,
      'Old paragraph.'.length,
      replacement,
    )

    act(() => {
      dispatchKey(view, 'Tab')
    })

    const readOutput = () => ({
      body: body.toJSON(),
      cursor: view.state.selection.main.head,
    })
    expect(readOutput()).toEqual({
      body: 'Accepted paragraph.\n\n\nTail paragraph.',
      cursor: 'Accepted paragraph.'.length,
    })
  })

  it.each(blockFixtures)(
    'moves to the blank line after a $name block that ends the accepted text',
    ({ block }) => {
      const source = 'Old paragraph.\n\nTail paragraph.'
      const from = 0
      const replacement = `Accepted paragraph.\n\n${block}`
      const { body, view } = editorFor(
        source,
        from,
        'Old paragraph.'.length,
        replacement,
      )

      act(() => {
        dispatchKey(view, 'Tab')
      })

      const readOutput = () => ({
        body: body.toJSON(),
        cursor: view.state.selection.main.head,
      })
      expect(readOutput()).toEqual({
        body: `${replacement}\n\nTail paragraph.`,
        cursor: replacement.length + 1,
      })
    },
  )

  it('keeps the cursor at accepted text end before a regular code block', () => {
    const source = 'Old paragraph.\n\nTail paragraph.'
    const replacement = 'Accepted paragraph.\n\n```ts\nconst value = 1\n```'
    const { body, view } = editorFor(
      source,
      0,
      'Old paragraph.'.length,
      replacement,
    )

    act(() => {
      dispatchKey(view, 'Tab')
    })

    const readOutput = () => ({
      body: body.toJSON(),
      cursor: view.state.selection.main.head,
    })
    expect(readOutput()).toEqual({
      body: `${replacement}\n\nTail paragraph.`,
      cursor: replacement.length,
    })
  })

  it('keeps the cursor at accepted text end before an invalid CardLink', () => {
    const source = 'Old paragraph.\n\nTail paragraph.'
    const replacement =
      'Accepted paragraph.\n\n<CardLink href="javascript:alert(1)" />'
    const { body, view } = editorFor(
      source,
      0,
      'Old paragraph.'.length,
      replacement,
    )

    act(() => {
      dispatchKey(view, 'Tab')
    })

    const readOutput = () => ({
      body: body.toJSON(),
      cursor: view.state.selection.main.head,
    })
    expect(readOutput()).toEqual({
      body: `${replacement}\n\nTail paragraph.`,
      cursor: replacement.length,
    })
  })

  it('uses the preceding blank line when the accepted block ends the document', () => {
    const card = '<CardLink href="https://example.test/card" />'
    const source = 'Old paragraph.\n\nTail paragraph.'
    const replacement = `Accepted paragraph.\n\n${card}`
    const { body, view } = editorFor(source, 0, source.length, replacement)

    act(() => {
      dispatchKey(view, 'Tab')
    })

    const readOutput = () => ({
      body: body.toJSON(),
      cursor: view.state.selection.main.head,
    })
    expect(readOutput()).toEqual({
      body: replacement,
      cursor: 'Accepted paragraph.\n'.length,
    })
  })

  it('opens and accepts the next suggestion when suggestions share a boundary', () => {
    const source = 'Old paragraph.\n\nTail paragraph.'
    const firstTo = 14
    const secondFrom = 14
    const { body, host, layer, view } = editorFor(source, 0, firstTo, 'New.')
    let result: ReturnType<typeof layer.setSuggestions> | undefined
    act(() => {
      result = layer.setSuggestions([
        { id: 'first', from: 0, to: firstTo, replacement: 'New.' },
        {
          id: 'second',
          from: secondFrom,
          to: source.length,
          replacement: '\n\nNew tail.',
        },
      ])
      view.dispatch({ selection: { anchor: 5 } })
    })
    if (!result) throw new Error('Could not set suggestions')
    if (result.isErr()) throw new Error('Could not set suggestions')

    act(() => {
      dispatchKey(view, 'Tab')
    })

    const readAfterFirst = () => ({
      body: body.toJSON(),
      cursor: view.state.selection.main.head,
      focusedCount: host.querySelectorAll('.suggestion-diff').length,
    })
    expect(readAfterFirst()).toEqual({
      body: 'New.\n\nTail paragraph.',
      cursor: 4,
      focusedCount: 1,
    })

    act(() => {
      dispatchKey(view, 'Tab')
    })

    const readAfterSecond = () => ({
      body: body.toJSON(),
      cursor: view.state.selection.main.head,
      suggestionCount: host.querySelectorAll('.suggestion-diff').length,
    })
    expect(readAfterSecond()).toEqual({
      body: 'New.\n\nNew tail.',
      cursor: 'New.\n\nNew tail.'.length,
      suggestionCount: 0,
    })
  })

  it('keeps a cursor inside a table cell after accepting a replacement', () => {
    const table = '| Name | Value |\n| --- | --- |\n| One | Two |'
    const source = `Intro.\n\n${table}\n\nTail.`
    const from = source.indexOf('One')
    const { body, view } = editorFor(source, from, from + 'One'.length, 'Uno')

    act(() => {
      dispatchKey(view, 'Tab')
    })

    const readOutput = () => ({
      body: body.toJSON(),
      cursor: view.state.selection.main.head,
    })
    expect(readOutput()).toEqual({
      body: `Intro.\n\n| Name | Value |\n| --- | --- |\n| Uno | Two |\n\nTail.`,
      cursor: from + 'Uno'.length,
    })
  })

  it('moves to the next remaining suggestion after accepting one', () => {
    const source = 'First paragraph.\n\nSecond paragraph.'
    const firstFrom = 0
    const secondFrom = source.indexOf('Second paragraph.')
    const { body, host, layer, view } = editorFor(
      source,
      firstFrom,
      'First paragraph.'.length,
      'Accepted first.',
    )
    let result: ReturnType<typeof layer.setSuggestions> | undefined
    act(() => {
      result = layer.setSuggestions([
        {
          id: 'first',
          from: firstFrom,
          to: 'First paragraph.'.length,
          replacement: 'Accepted first.',
        },
        {
          id: 'second',
          from: secondFrom,
          to: source.length,
          replacement: 'Accepted second.',
        },
      ])
    })
    if (!result) throw new Error('Could not set suggestions')
    if (result.isErr()) throw new Error('Could not set suggestions')

    act(() => {
      view.dispatch({ selection: { anchor: firstFrom } })
      dispatchKey(view, 'Tab')
      dispatchKey(view, ']', true)
    })

    const readOutput = () => ({
      body: body.toJSON(),
      cursor: view.state.selection.main.head,
      focusedTarget: host.querySelector('.suggestion-diff')?.textContent,
    })
    expect(readOutput()).toEqual({
      body: 'Accepted first.\n\nSecond paragraph.',
      cursor: 'Accepted first.\n\n'.length,
      focusedTarget: 'Second paragraphAccepted second.',
    })
  })

  it.each(blockFixtures)(
    'uses the following blank line when a deletion before a $name block starts the document',
    ({ block }) => {
      const source = `Remove this paragraph.\n\n${block}\n\nTail paragraph.`
      const to = source.indexOf(block)
      const { body, view } = editorFor(source, 0, to, '')

      act(() => {
        dispatchKey(view, 'Tab')
      })

      const readOutput = () => ({
        body: body.toJSON(),
        cursor: view.state.selection.main.head,
      })
      expect(readOutput()).toEqual({
        body: `${block}\n\nTail paragraph.`,
        cursor: block.length + 1,
      })
    },
  )

  it('uses the preceding blank line when deletion ends before a CardLink', () => {
    const card = '<CardLink href="https://example.test/card" />'
    const source = `Intro.\n\nRemove this paragraph.\n\n${card}\n\nTail.`
    const from = source.indexOf('Remove this paragraph.')
    const to = source.indexOf(card)
    const { body, content, view } = editorFor(source, from, to, '')

    act(() => {
      dispatchKey(view, 'Tab')
    })

    const readOutput = () => ({
      body: body.toJSON(),
      cursor: view.state.selection.main.head,
      cardCount: content.querySelectorAll('[data-mdx-card-link]').length,
    })
    expect(readOutput()).toEqual({
      body: `Intro.\n\n${card}\n\nTail.`,
      cursor: 'Intro.\n'.length,
      cardCount: 1,
    })
  })

  it('keeps the deleted location visible before a tall table', () => {
    const table = [
      '| Name | Value |',
      '| --- | --- |',
      ...Array.from(
        { length: 30 },
        (_, index) => `| Row ${String(index)} | Value |`,
      ),
    ].join('\n')
    const source = `Intro paragraph.\n\nRemove this paragraph.\n\n${table}\n\nTail paragraph.`
    const from = source.indexOf('Remove this paragraph.')
    const to = source.indexOf(table)
    const { body, view } = editorFor(source, from, to, '')
    view.scrollDOM.style.height = '500px'
    view.scrollDOM.style.overflowY = 'auto'

    act(() => {
      dispatchKey(view, 'Tab')
    })

    const cursorRect = view.coordsAtPos(view.state.selection.main.head)
    const scrollRect = view.scrollDOM.getBoundingClientRect()
    const readOutput = () => ({
      body: body.toJSON(),
      cursor: view.state.selection.main.head,
      cursorVisible:
        cursorRect !== null &&
        cursorRect.top >= scrollRect.top &&
        cursorRect.bottom <= scrollRect.bottom,
    })
    expect(readOutput()).toEqual({
      body: `Intro paragraph.\n\n${table}\n\nTail paragraph.`,
      cursor: 'Intro paragraph.\n'.length,
      cursorVisible: true,
    })
  })

  it('keeps a CardLink rendered when deleting evidence-backed text before it', async () => {
    const claim = 'Remove this paragraph.'
    const card = '<CardLink href="https://example.test/guide" />'
    const source = `${claim}\n\n${card}\n\nTail paragraph.`
    const { body, content, view } = editorFor(
      source,
      0,
      claim.length + 2,
      '',
      (doc) => {
        seedEvidence(doc, {
          id: 'suggestion-acceptance-evidence',
          from: 0,
          to: claim.length,
          claim,
          sourceId: null,
          quote: claim,
          verdict: 'supported',
          checkedAt: '2026-01-01T00:00:00.000Z',
        })
      },
    )

    act(() => {
      dispatchKey(view, 'Tab')
    })

    const readOutput = () => ({
      body: body.toJSON(),
      cursor: view.state.selection.main.head,
      cardCount: content.querySelectorAll('[data-mdx-card-link]').length,
    })
    await vi.waitFor(() => {
      expect(readOutput()).toEqual({
        body: `${card}\n\nTail paragraph.`,
        cursor: card.length + 1,
        cardCount: 1,
      })
    })
  })

  it('scrolls the accepted text into view', () => {
    const source = Array.from(
      { length: 45 },
      (_, index) => `Paragraph ${String(index)}.`,
    ).join('\n\n')
    const from = source.indexOf('Paragraph 35.')
    const { view } = editorFor(
      source,
      from,
      from + 'Paragraph 35.'.length,
      'Accepted text.',
    )
    view.scrollDOM.style.height = '120px'
    view.scrollDOM.style.overflowY = 'auto'
    view.scrollDOM.scrollTop = 0

    act(() => {
      dispatchKey(view, 'Tab')
    })

    const cursorRect = view.coordsAtPos(view.state.selection.main.head)
    const scrollRect = view.scrollDOM.getBoundingClientRect()
    const readOutput = () => ({
      cursor: view.state.selection.main.head,
      scrolled: view.scrollDOM.scrollTop > 0,
      cursorVisible:
        cursorRect !== null &&
        cursorRect.top >= scrollRect.top &&
        cursorRect.bottom <= scrollRect.bottom,
    })
    expect(readOutput()).toEqual({
      cursor: from + 'Accepted text.'.length,
      scrolled: true,
      cursorVisible: true,
    })
  })
})
