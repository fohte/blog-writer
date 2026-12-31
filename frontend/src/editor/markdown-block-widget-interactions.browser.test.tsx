import { syntaxTreeAvailable } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import * as Y from 'yjs'

import { mountMarkdownEditor } from '#editor/__tests__/markdown-editor-setup.test'
import { DomWidget } from '#editor/dom-widget'
import { createSuggestionLayer } from '#editor/suggestion-layer'

function seedEvidence(
  doc: Y.Doc,
  evidence: {
    id: string
    from: number
    to: number
    claim: string
    sourceId: string | null
    quote: string
    verdict: 'supported' | 'insufficient' | 'outdated' | 'contradicted'
    checkedAt: string
  },
): void {
  const body = doc.getText('body')
  const data = new Y.Map<unknown>()
  data.set(
    'from',
    Y.relativePositionToJSON(
      Y.createRelativePositionFromTypeIndex(body, evidence.from, 1),
    ),
  )
  data.set(
    'to',
    Y.relativePositionToJSON(
      Y.createRelativePositionFromTypeIndex(body, evidence.to, -1),
    ),
  )
  data.set('claim', evidence.claim)
  data.set('sourceId', evidence.sourceId)
  data.set('quote', evidence.quote)
  data.set('verdict', evidence.verdict)
  data.set('checkedAt', evidence.checkedAt)
  doc.getMap<Y.Map<unknown>>('evidence').set(evidence.id, data)
}

const tableSource = [
  '| Feature | Offline |',
  '| :--- | ---: |',
  '| Tables | Yes |',
].join('\n')
const imageSource =
  '![Sample](https://assets.example.test/images/sample.webp?w=640&h=360)'
const clickableImageSource = imageSource
const mermaidSource = '```mermaid\ngraph LR\n  Draft --> Preview\n```'
const localImageSource =
  "![Sample](data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='320'%20height='180'%3E%3C/svg%3E)"
const imageGridSource = `<ImageGrid>\n${localImageSource}\n${localImageSource}\n</ImageGrid>`
const cardLinkSource = '<CardLink href="https://docs.example.test/card" />'
const speakerDeckSource = '<SpeakerDeck id="deck123" />'
const linkTableSource = [
  '| Feature | Guide |',
  '| --- | --- |',
  '| Links | [Open](https://assets.example.test/guide) |',
].join('\n')

function hasEditorSource(content: HTMLElement, source: string): boolean {
  const visibleText = [...content.querySelectorAll<HTMLElement>('.cm-line')]
    .map((line) => line.textContent)
    .join('')
  return visibleText.includes(source.replaceAll('\n', ''))
}

describe('Markdown block widget interactions', () => {
  it.each([
    {
      block: 'table',
      markdown: tableSource,
      selector: 'table td',
      previewSelector: 'table',
    },
    {
      block: 'image',
      markdown: clickableImageSource,
      selector: 'figure',
      previewSelector: 'figure',
    },
    {
      block: 'Mermaid diagram',
      markdown: mermaidSource,
      selector: 'figure',
      previewSelector: 'figure',
    },
  ])(
    'opens the Markdown source when the rendered $block is clicked',
    async ({ block, markdown, selector, previewSelector }) => {
      const source = `before\n\n${markdown}\n\nafter`
      const from = source.indexOf(markdown)
      const to = from + markdown.length
      const { body, content } = mountMarkdownEditor(source)
      const view = content ? EditorView.findFromDOM(content) : null
      const target = content?.querySelector(selector)
      if (!view || !content || !target)
        throw new Error(`The ${block} preview did not mount`)

      await act(async () => {
        await userEvent.click(target)
      })

      const readOutput = () => ({
        body: body.toJSON(),
        cursorInsideBlock:
          view.state.selection.main.head >= from &&
          view.state.selection.main.head <= to,
        renderedPreviewCount: content.querySelectorAll(previewSelector).length,
      })
      expect(readOutput()).toEqual({
        body: source,
        cursorInsideBlock: true,
        renderedPreviewCount: block === 'table' ? 0 : 1,
      })
    },
  )

  it('keeps a table link clickable without opening the Markdown source', async () => {
    const source = `before\n\n${linkTableSource}\n\nafter`
    const { body, content } = mountMarkdownEditor(source)
    const anchor = content?.querySelector<HTMLAnchorElement>('table a')
    if (!content || !anchor) throw new Error('The table link did not mount')
    let clicked = false
    anchor.addEventListener('click', (event) => {
      clicked = true
      event.preventDefault()
    })

    await act(async () => {
      await userEvent.click(anchor)
    })

    const readOutput = () => ({
      body: body.toJSON(),
      clicked,
      href: anchor.getAttribute('href'),
      renderedTableCount: content.querySelectorAll('table').length,
      sourceVisible: hasEditorSource(content, '| Feature | Guide |'),
    })
    expect(readOutput()).toEqual({
      body: source,
      clicked: true,
      href: 'https://assets.example.test/guide',
      renderedTableCount: 1,
      sourceVisible: false,
    })
  })

  it('activates a focused table link with Enter without editing the body', async () => {
    const source = `top\n\n${linkTableSource}\n\nafter`
    const { body, content } = mountMarkdownEditor(source)
    const anchor = content?.querySelector<HTMLAnchorElement>('table a')
    if (!content || !anchor) throw new Error('The table link did not mount')
    let clicked = false
    anchor.addEventListener('click', (event) => {
      clicked = true
      event.preventDefault()
    })
    anchor.focus()

    await act(async () => {
      await userEvent.keyboard('{Enter}')
    })

    const readOutput = () => ({
      body: body.toJSON(),
      clicked,
      previewCount: content.querySelectorAll('table').length,
      sourceVisible: hasEditorSource(content, linkTableSource),
    })
    expect(readOutput()).toEqual({
      body: source,
      clicked: true,
      previewCount: 1,
      sourceVisible: false,
    })
  })

  it('keeps a touch scroll on a table preview and enters only on tap', () => {
    const source = `before\n\n${tableSource}\n\nafter`
    const from = source.indexOf(tableSource)
    const to = from + tableSource.length
    const { body, content } = mountMarkdownEditor(source)
    const view = content ? EditorView.findFromDOM(content) : null
    const table = content?.querySelector('table')
    if (!view || !content || !table)
      throw new Error('The table preview did not mount')

    act(() => {
      table.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          pointerId: 1,
          pointerType: 'touch',
          button: 0,
        }),
      )
      table.dispatchEvent(
        new PointerEvent('pointermove', {
          bubbles: true,
          pointerId: 1,
          pointerType: 'touch',
          button: -1,
          clientY: 40,
        }),
      )
      table.dispatchEvent(
        new PointerEvent('pointercancel', {
          bubbles: true,
          pointerId: 1,
          pointerType: 'touch',
          button: -1,
        }),
      )
    })
    const afterScroll = {
      body: body.toJSON(),
      cursorInsideTable:
        view.state.selection.main.head >= from &&
        view.state.selection.main.head <= to,
      renderedTableCount: content.querySelectorAll('table').length,
      sourceVisible: hasEditorSource(content, tableSource),
    }

    act(() => {
      table.dispatchEvent(
        new PointerEvent('pointerdown', {
          bubbles: true,
          cancelable: true,
          pointerId: 2,
          pointerType: 'touch',
          button: 0,
        }),
      )
      table.dispatchEvent(
        new MouseEvent('mousedown', {
          bubbles: true,
          cancelable: true,
          button: 0,
        }),
      )
      table.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          pointerId: 2,
          pointerType: 'touch',
          button: 0,
        }),
      )
      table.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, button: 0 }),
      )
      table.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          button: 0,
        }),
      )
    })

    const afterTap = {
      body: body.toJSON(),
      cursorInsideTable:
        view.state.selection.main.head >= from &&
        view.state.selection.main.head <= to,
      renderedTableCount: content.querySelectorAll('table').length,
      sourceVisible: hasEditorSource(content, tableSource),
    }
    const readOutput = () => ({ afterScroll, afterTap })
    expect(readOutput()).toEqual({
      afterScroll: {
        body: source,
        cursorInsideTable: false,
        renderedTableCount: 1,
        sourceVisible: false,
      },
      afterTap: {
        body: source,
        cursorInsideTable: true,
        renderedTableCount: 0,
        sourceVisible: true,
      },
    })
  })

  it.each([
    {
      block: 'table',
      markdown: tableSource,
      direction: 'down',
      key: 'ArrowDown',
      fromBefore: true,
    },
    {
      block: 'table',
      markdown: tableSource,
      direction: 'up',
      key: 'ArrowUp',
      fromBefore: false,
    },
    {
      block: 'image',
      markdown: clickableImageSource,
      direction: 'down',
      key: 'ArrowDown',
      fromBefore: true,
    },
    {
      block: 'image',
      markdown: clickableImageSource,
      direction: 'up',
      key: 'ArrowUp',
      fromBefore: false,
    },
    {
      block: 'Mermaid diagram',
      markdown: mermaidSource,
      direction: 'down',
      key: 'ArrowDown',
      fromBefore: true,
    },
    {
      block: 'Mermaid diagram',
      markdown: mermaidSource,
      direction: 'up',
      key: 'ArrowUp',
      fromBefore: false,
    },
  ])(
    'enters a rendered $block with Arrow $direction',
    async ({ block, markdown, key, fromBefore }) => {
      const source = `before\n\n${markdown}\n\nafter`
      const from = source.indexOf(markdown)
      const to = from + markdown.length
      const { body, content } = mountMarkdownEditor(source, [], undefined, {
        initialSelection: {
          anchor: fromBefore ? 'before'.length : to + 2,
        },
      })
      const view = content ? EditorView.findFromDOM(content) : null
      if (!view || !content)
        throw new Error('The Markdown editor did not mount')
      content.focus()

      await act(async () => {
        await userEvent.keyboard(`{${key}}`)
      })

      const readOutput = () => ({
        body: body.toJSON(),
        cursorInsideBlock:
          view.state.selection.main.head >= from &&
          view.state.selection.main.head <= to,
        renderedPreviewCount: content.querySelectorAll('figure, table').length,
      })
      expect(readOutput()).toEqual({
        body: source,
        cursorInsideBlock: true,
        renderedPreviewCount: block === 'table' ? 0 : 1,
      })
    },
  )

  it.each([
    { name: 'start', boundary: 'start' },
    { name: 'end', boundary: 'end' },
  ] as const)(
    'inserts typed text at the table $name boundary',
    async ({ boundary }) => {
      const source = `b\n${tableSource}\n\nz`
      const from = 2
      const to = from + tableSource.length
      const position = boundary === 'start' ? from : to
      const expected =
        boundary === 'start'
          ? `b\nZ${tableSource}\n\nz`
          : `b\n${tableSource}Z\n\nz`
      const { body, content } = mountMarkdownEditor(source)
      const view = content ? EditorView.findFromDOM(content) : null
      if (!view || !content)
        throw new Error('The Markdown editor did not mount')
      view.dispatch({ selection: { anchor: position } })
      view.focus()

      await act(async () => {
        await userEvent.keyboard('Z')
      })

      const readOutput = () => ({
        body: body.toJSON(),
        head: view.state.selection.main.head,
      })
      expect(readOutput()).toEqual({
        body: expected,
        head: position + 1,
      })
    },
  )

  it.each([
    { name: 'paste', method: 'paste' },
    { name: 'drop', method: 'drop' },
  ])(
    'does not process an image $name without an uploader',
    async ({ method }) => {
      const source = 'Keep this paragraph.'
      const { body, content, host } = mountMarkdownEditor(source)
      if (!content) throw new Error('The Markdown editor did not mount')
      const transfer = new DataTransfer()
      transfer.items.add(
        new File(['image data'], 'sample.png', { type: 'image/png' }),
      )
      const event =
        method === 'paste'
          ? new Event('paste', { bubbles: true, cancelable: true })
          : new DragEvent('drop', {
              bubbles: true,
              cancelable: true,
              dataTransfer: transfer,
              clientX: 1,
              clientY: 1,
            })
      if (method === 'paste')
        Object.defineProperty(event, 'clipboardData', { value: transfer })
      await act(async () => {
        content.dispatchEvent(event)
        await Promise.resolve()
      })

      const readOutput = () => ({
        body: body.toJSON(),
        defaultPrevented: event.defaultPrevented,
        error: host.querySelector('[role="alert"]')?.textContent ?? null,
      })
      expect(readOutput()).toEqual({
        body: source,
        defaultPrevented: true,
        error: null,
      })
    },
  )

  it('renders a tail table when background parsing reaches it after scrolling', async () => {
    const prefix = 'A sentence for delayed Markdown parsing.\n\n'.repeat(360)
    const source = `${prefix}${tableSource}`
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: 0 },
      forceParseOnMount: false,
    })
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view || !content) throw new Error('The Markdown editor did not mount')
    const initialSyntaxTreeAvailable = syntaxTreeAvailable(view.state)
    const initialTableCount = content.querySelectorAll('table').length
    view.dispatch({
      effects: EditorView.scrollIntoView(source.length, { y: 'end' }),
    })

    await act(async () => {
      await vi.waitUntil(() => content.querySelector('table') !== null, {
        timeout: 10_000,
      })
    })

    const readOutput = () => ({
      bodyLength: body.length,
      cursor: view.state.selection.main.head,
      initialSyntaxTreeAvailable,
      initialTableCount,
      renderedTableCount: content.querySelectorAll('table').length,
      tailCell: content.querySelector('tbody tr td')?.textContent ?? null,
    })
    expect(readOutput()).toEqual({
      bodyLength: source.length,
      cursor: 0,
      initialSyntaxTreeAvailable: false,
      initialTableCount: 0,
      renderedTableCount: 1,
      tailCell: 'Tables',
    })
  })

  it('preserves block previews when text above them changes', async () => {
    const source = [
      'top',
      '',
      tableSource,
      '',
      mermaidSource,
      '',
      tableSource,
      '',
      localImageSource,
      '',
      'end',
    ].join('\n')
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: 'top'.length },
    })
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view || !content) throw new Error('The Markdown editor did not mount')
    const toDOM = vi.spyOn(DomWidget.prototype, 'toDOM')
    await act(async () => {
      await vi.waitUntil(
        () =>
          content.querySelector('svg') !== null &&
          content.querySelectorAll('table').length === 2 &&
          content.querySelector('figure img') !== null,
      )
    })
    const initialRenderCount = toDOM.mock.calls.length
    const initialSvg = content.querySelector('svg')

    try {
      await act(async () => {
        view.focus()
        await userEvent.type(view.contentDOM, ' updated')
        await vi.waitUntil(
          () =>
            body.toJSON() === source.replace('top', 'top updated') &&
            syntaxTreeAvailable(view.state),
        )
      })

      const readOutput = () => ({
        body: body.toJSON(),
        diagramCount: content.querySelectorAll('svg').length,
        previewCount: content.querySelectorAll('table, figure').length,
        renderCount: toDOM.mock.calls.length,
        svgReused: content.querySelector('svg') === initialSvg,
      })
      expect(readOutput()).toEqual({
        body: source.replace('top', 'top updated'),
        diagramCount: 1,
        previewCount: 4,
        renderCount: initialRenderCount,
        svgReused: true,
      })
    } finally {
      toDOM.mockRestore()
    }
  })

  it('shows no move handles next to Markdown text or rendered previews', async () => {
    const source = [
      '# Heading',
      '',
      'Paragraph.',
      '',
      tableSource,
      '',
      localImageSource,
      '',
      mermaidSource,
      '',
      imageGridSource,
      '',
      cardLinkSource,
      '',
      speakerDeckSource,
    ].join('\n')
    const { content } = mountMarkdownEditor(source, [], undefined, {
      enableBlockMovement: true,
      initialSelection: { anchor: 0 },
    })
    if (!content) throw new Error('The Markdown editor did not mount')
    await vi.waitUntil(
      () => content.querySelectorAll('.cm-markdown-block-widget').length === 6,
    )

    const readOutput = () => ({
      blockHandleCount: content.querySelectorAll('.cm-block-drag-handle')
        .length,
      handleGlyphVisible: content.textContent.includes('⠿'),
      renderedWidgetCount: content.querySelectorAll('.cm-markdown-block-widget')
        .length,
    })
    expect(readOutput()).toEqual({
      blockHandleCount: 0,
      handleGlyphVisible: false,
      renderedWidgetCount: 6,
    })
  })

  it.each([
    {
      block: 'table',
      markdown: tableSource,
      selector: 'table td',
    },
    {
      block: 'image',
      markdown: localImageSource,
      selector: 'figure img',
    },
    {
      block: 'Mermaid diagram',
      markdown: mermaidSource,
      selector: 'svg',
    },
  ])(
    'moves a $block after the next paragraph from its preview with Alt plus Down',
    async ({ markdown, selector }) => {
      const source = `Before paragraph.\n\n${markdown}\n\nAfter paragraph.`
      const { body, content } = mountMarkdownEditor(source, [], undefined, {
        enableBlockMovement: true,
        initialSelection: { anchor: source.length },
      })
      if (!content) throw new Error('The Markdown editor did not mount')
      const view = EditorView.findFromDOM(content)
      if (!view) throw new Error('The Markdown editor view did not mount')
      const preview = await vi.waitUntil(() =>
        content.querySelector<HTMLElement>(selector),
      )
      const widget = preview.closest<HTMLElement>('.cm-markdown-block-widget')
      if (!widget) throw new Error('The block widget did not mount')

      await act(async () => {
        await userEvent.click(widget)
        await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}')
      })

      const moved = `Before paragraph.\n\nAfter paragraph.\n\n${markdown}\n`
      const blockFrom = moved.indexOf(markdown)
      const readOutput = () => ({
        body: body.toJSON(),
        editor: view.state.doc.toString(),
        cursorInsideBlock:
          view.state.selection.main.head >= blockFrom &&
          view.state.selection.main.head <= blockFrom + markdown.length,
      })
      expect(readOutput()).toEqual({
        body: moved,
        editor: moved,
        cursorInsideBlock: true,
      })
    },
  )

  it('enters SpeakerDeck source from its top margin and moves it with Alt plus Down', async () => {
    const markdown = '<SpeakerDeck id="deck123" />'
    const source = `Before paragraph.\n\n${markdown}\n\nAfter paragraph.`
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      enableBlockMovement: true,
      initialSelection: { anchor: source.length },
    })
    if (!content) throw new Error('The Markdown editor did not mount')
    const view = EditorView.findFromDOM(content)
    if (!view) throw new Error('The Markdown editor view did not mount')
    const widget = await vi.waitUntil(() =>
      content.querySelector<HTMLElement>(
        '.cm-markdown-block-widget:has(iframe)',
      ),
    )
    const frame = widget.querySelector('iframe')
    if (!frame) throw new Error('The SpeakerDeck frame did not mount')
    const widgetRect = widget.getBoundingClientRect()
    const preview = frame.parentElement
    if (
      preview?.classList.contains('my-8') !== true ||
      getComputedStyle(widget).display !== 'flow-root'
    )
      throw new Error('The SpeakerDeck preview margin is not contained')

    await act(async () => {
      widget.dispatchEvent(
        new MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          clientX: widgetRect.left + widgetRect.width / 2,
          clientY: widgetRect.top + 4,
        }),
      )
      await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}')
    })

    const moved = `Before paragraph.\n\nAfter paragraph.\n\n${markdown}\n`
    const readOutput = () => ({
      body: body.toJSON(),
      editor: view.state.doc.toString(),
      sourceVisible: hasEditorSource(content, markdown),
      cursor: view.state.selection.main.head,
    })
    expect(readOutput()).toEqual({
      body: moved,
      editor: moved,
      sourceVisible: true,
      cursor: moved.indexOf(markdown),
    })
  })

  it.each([
    { block: 'table', markdown: tableSource, previewSelector: 'table' },
    { block: 'image', markdown: imageSource, previewSelector: 'figure' },
    {
      block: 'Mermaid diagram',
      markdown: mermaidSource,
      previewSelector: 'figure',
    },
  ])(
    'keeps an evidence marker visible over a $block instead of replacing its source',
    ({ block, markdown, previewSelector }) => {
      const source = `before\n\n${markdown}\n\nafter`
      const from = source.indexOf(markdown)
      const { body, content } = mountMarkdownEditor(source, [], undefined, {
        prepareDoc: (doc) => {
          seedEvidence(doc, {
            id: `evidence-${block}`,
            from,
            to: from + markdown.length,
            claim: markdown,
            sourceId: null,
            quote: 'The block provides supporting information.',
            verdict: 'supported',
            checkedAt: '2026-02-01T00:00:00.000Z',
          })
        },
      })
      if (!content) throw new Error('The Markdown editor did not mount')

      const readOutput = () => ({
        body: body.toJSON(),
        evidenceMarker:
          content.querySelector('.cm-evidence-marker')?.textContent ?? null,
        sourceVisible: hasEditorSource(content, markdown),
        renderedPreviewCount: content.querySelectorAll(previewSelector).length,
      })
      expect(readOutput()).toEqual({
        body: source,
        evidenceMarker: '[?]',
        sourceVisible: true,
        renderedPreviewCount: 0,
      })
    },
  )

  it.each([
    { block: 'table', markdown: tableSource, previewSelector: 'table' },
    { block: 'image', markdown: imageSource, previewSelector: 'figure' },
    {
      block: 'Mermaid diagram',
      markdown: mermaidSource,
      previewSelector: 'figure',
    },
  ])(
    'keeps suggestion markers and focused diffs visible over a $block',
    ({ block, markdown, previewSelector }) => {
      const source = `before\n\n${markdown}\n\nafter`
      const from = source.indexOf(markdown)
      const suggestionId = `${block}-suggestion`
      const layer = createSuggestionLayer({
        initialSuggestions: [
          {
            id: suggestionId,
            from,
            to: from + markdown.length,
            replacement: 'A revised block.',
          },
        ],
      })
      const { body, content } = mountMarkdownEditor(
        source,
        [layer.extension],
        undefined,
        { initialSelection: { anchor: 0 } },
      )
      if (!content) throw new Error('The Markdown editor did not mount')
      const unfocused = {
        body: body.toJSON(),
        marker:
          content.querySelector('.cm-suggestion-marker')?.textContent ?? null,
        renderedPreviewCount: content.querySelectorAll(previewSelector).length,
      }

      act(() => {
        layer.focus(suggestionId)
      })

      const focused = {
        body: body.toJSON(),
        diff:
          content.querySelector('.suggestion-diff-text')?.textContent ?? null,
        renderedPreviewCount: content.querySelectorAll(previewSelector).length,
      }
      const readOutput = () => ({ unfocused, focused })
      expect(readOutput()).toEqual({
        unfocused: {
          body: source,
          marker: '提案',
          renderedPreviewCount: 0,
        },
        focused: {
          body: source,
          diff: markdown + 'A revised block.',
          renderedPreviewCount: 0,
        },
      })
    },
  )

  it('restores image source when a suggestion is added after mounting', () => {
    const source = `before\n\n${imageSource}\n\nafter`
    const from = source.indexOf(imageSource)
    const layer = createSuggestionLayer()
    const { body, content } = mountMarkdownEditor(
      source,
      [layer.extension],
      undefined,
      { initialSelection: { anchor: 0 } },
    )
    if (!content) throw new Error('The Markdown editor did not mount')
    const initial = {
      body: body.toJSON(),
      renderedPreviewCount: content.querySelectorAll('figure').length,
      sourceVisible: hasEditorSource(content, imageSource),
    }
    let suggestionSet = false

    act(() => {
      suggestionSet = layer
        .setSuggestions([
          {
            id: 'image-suggestion',
            from,
            to: from + imageSource.length,
            replacement: 'A revised image.',
          },
        ])
        .isOk()
    })

    const readOutput = () => ({
      initial,
      afterSuggestion: {
        body: body.toJSON(),
        renderedPreviewCount: content.querySelectorAll('figure').length,
        sourceVisible: hasEditorSource(content, imageSource),
        suggestionMarker:
          content.querySelector('.cm-suggestion-marker')?.textContent ?? null,
      },
      suggestionSet,
    })
    expect(readOutput()).toEqual({
      initial: {
        body: source,
        renderedPreviewCount: 1,
        sourceVisible: false,
      },
      afterSuggestion: {
        body: source,
        renderedPreviewCount: 0,
        sourceVisible: true,
        suggestionMarker: '提案',
      },
      suggestionSet: true,
    })
  })
})
