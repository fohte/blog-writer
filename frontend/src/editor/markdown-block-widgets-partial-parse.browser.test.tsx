import { syntaxTree, syntaxTreeAvailable } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'

import { mountMarkdownEditor } from '#editor/__tests__/markdown-editor-setup.test'
import { DomWidget } from '#editor/dom-widget'
import { blockWidgetExclusionProviders } from '#editor/markdown-block-widget-exclusions'
import { markdownImageCaptionStateField } from '#editor/markdown-image-caption-state'

const tableSource = [
  '| Feature | Offline |',
  '| :--- | ---: |',
  '| Tables | Yes |',
].join('\n')
const mermaidSource = '```mermaid\ngraph LR\n  Draft --> Preview\n```'
const imageSource =
  "![Sample](data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='1'%20height='1'%3E%3C/svg%3E)"
const cardLinkSource = '<CardLink href="https://assets.example.test/guide" />'

afterEach(() => {
  vi.restoreAllMocks()
})

function parseInterrupter(interruptAt: number, steps = 1) {
  const timeline: {
    cut: boolean
    available: boolean
    parsedTo: number
  }[] = []
  let docChanges = 0
  let interrupting = false
  let calls = 0
  const realNow = Date.now.bind(Date)
  const now = vi
    .spyOn(Date, 'now')
    .mockImplementation(() =>
      interrupting ? calls++ * (20 / (steps - 0.5)) : realNow(),
    )
  const extension = [
    EditorState.transactionFilter.of((transaction) => {
      if (transaction.docChanged && ++docChanges === interruptAt)
        interrupting = true
      return transaction
    }),
    EditorView.updateListener.of((update) => {
      const cut = interrupting
      interrupting = false
      const treeChanged =
        syntaxTree(update.startState) !== syntaxTree(update.state)
      if (!update.docChanged && !treeChanged) return
      timeline.push({
        cut,
        available: syntaxTreeAvailable(update.state),
        parsedTo: syntaxTree(update.state).length,
      })
    }),
  ]
  return {
    extension,
    now,
    timeline,
    interruptedParses: () =>
      timeline.filter(({ cut }) => cut).map(({ available }) => available),
  }
}

describe('block previews during interrupted parsing', () => {
  it('adds heading decorations when an interrupted parse completes', async () => {
    const prefix = Array.from(
      { length: 15 },
      (_, index) => `paragraph ${String(index)}`,
    ).join('\n\n')
    const heading = '## delayed heading'
    const source = `${prefix}\n\n${heading}`
    const interrupter = parseInterrupter(1)
    const { content } = mountMarkdownEditor(
      source,
      [interrupter.extension],
      undefined,
      { initialSelection: { anchor: 0 } },
    )
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view || !content) throw new Error('The Markdown editor did not mount')

    try {
      act(() => {
        view.dispatch({ changes: { from: 0, insert: 'x' } })
      })

      const readOutput = () => ({
        headingClass: content.querySelector('.cm-md-heading-2') !== null,
        interruptedParses: interrupter.interruptedParses(),
        parseAvailable: syntaxTreeAvailable(view.state),
        headingBeyondParse:
          syntaxTree(view.state).length < source.indexOf(heading),
      })
      const expectedInterruptedOutput = {
        headingClass: false,
        interruptedParses: [false],
        parseAvailable: false,
        headingBeyondParse: true,
      }
      expect(readOutput()).toEqual(expectedInterruptedOutput)

      await vi.waitUntil(() => syntaxTreeAvailable(view.state), {
        timeout: 5_000,
      })

      expect(readOutput()).toEqual({
        headingClass: true,
        interruptedParses: [false],
        parseAvailable: true,
        headingBeyondParse: false,
      })
    } finally {
      interrupter.now.mockRestore()
    }
  })

  it('keeps one image grid preview when parsing stops inside its source', async () => {
    const image = (alt: string) => imageSource.replace('Sample', alt)
    const source = `intro\n\n<ImageGrid>\n${image('first')}\n\n${image('second')}\n</ImageGrid>\n\nend`
    const interrupter = parseInterrupter(1, 2)
    const { content } = mountMarkdownEditor(
      source,
      [interrupter.extension],
      undefined,
      { initialSelection: { anchor: source.length } },
    )
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view || !content) throw new Error('The Markdown editor did not mount')
    const toDOM = vi.spyOn(DomWidget.prototype, 'toDOM')
    const initialWidget = content.querySelector('.cm-markdown-block-widget')
    const initialRenderCount = toDOM.mock.calls.length

    try {
      act(() => {
        view.dispatch({
          changes: { from: source.indexOf('second'), insert: 'x' },
        })
      })

      const closingTagStart = source.indexOf('</ImageGrid>')
      const cutAt = interrupter.timeline.find(({ cut }) => cut)?.parsedTo ?? -1
      const readInterruptedOutput = () => ({
        interruptedParses: interrupter.interruptedParses(),
        parsedInsideGrid:
          cutAt > source.indexOf('first') && cutAt <= closingTagStart,
        sameWidget:
          content.querySelector('.cm-markdown-block-widget') === initialWidget,
        renderCount: toDOM.mock.calls.length,
        widgetCount: content.querySelectorAll('.cm-markdown-block-widget')
          .length,
        imageAlts: [
          ...content.querySelectorAll<HTMLImageElement>('figure img'),
        ].map((imageElement) => imageElement.alt),
      })
      const expectedInterruptedOutput = {
        interruptedParses: [false],
        parsedInsideGrid: true,
        sameWidget: true,
        renderCount: initialRenderCount,
        widgetCount: 1,
        imageAlts: ['first', 'second'],
      }
      expect(readInterruptedOutput()).toEqual(expectedInterruptedOutput)

      await vi.waitUntil(() => syntaxTreeAvailable(view.state), {
        timeout: 5_000,
      })
      const readCompletedOutput = () => ({
        widgetCount: content.querySelectorAll('.cm-markdown-block-widget')
          .length,
        imageAlts: [
          ...content.querySelectorAll<HTMLImageElement>('figure img'),
        ].map((imageElement) => imageElement.alt),
      })
      const expectedCompletedOutput = {
        widgetCount: 1,
        imageAlts: ['first', 'xsecond'],
      }
      expect(readCompletedOutput()).toEqual(expectedCompletedOutput)
    } finally {
      toDOM.mockRestore()
      interrupter.now.mockRestore()
    }
  })

  it('keeps an active image caption through an interrupted parse', async () => {
    const prefix = Array.from(
      { length: 24 },
      (_, index) => `paragraph ${String(index)}`,
    ).join('\n\n')
    const image = '![before](https://image.example.test/photo.png)'
    const source = `${prefix}\n\n${image}`
    const interrupter = parseInterrupter(2)
    const { body, content } = mountMarkdownEditor(
      source,
      [interrupter.extension],
      undefined,
      { initialSelection: { anchor: source.length } },
    )
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view || !content) throw new Error('The Markdown editor did not mount')

    try {
      await vi.waitUntil(() => syntaxTreeAvailable(view.state), {
        timeout: 5_000,
      })
      const initialInput = content.querySelector<HTMLTextAreaElement>(
        'figcaption textarea',
      )
      if (!initialInput)
        throw new Error('The image caption input did not mount')
      await userEvent.fill(initialInput, 'edited')
      await vi.waitUntil(() => syntaxTreeAvailable(view.state), {
        timeout: 5_000,
      })
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          resolve()
        })
      })
      const input = content.querySelector<HTMLTextAreaElement>(
        'figcaption textarea',
      )
      if (!input)
        throw new Error('The image caption input did not remain available')
      const currentImageStart = body.toJSON().indexOf('![')
      body.insert(currentImageStart, 'Inserted\n')
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          resolve()
        })
      })
      const continuedInput = content.querySelector<HTMLTextAreaElement>(
        'figcaption textarea',
      )
      if (!continuedInput)
        throw new Error('The image caption input did not remain available')

      const readInterruptedOutput = () => ({
        body: body.toJSON(),
        caption: continuedInput.value,
        editing:
          view.state.field(markdownImageCaptionStateField)?.id !== undefined,
        focused: document.activeElement === continuedInput,
        interruptedParses: interrupter.interruptedParses(),
        parsedBeforeImage: syntaxTree(view.state).length < currentImageStart,
        widgetCount: content.querySelectorAll('.cm-markdown-block-widget')
          .length,
      })
      const interruptedState = readInterruptedOutput()
      await userEvent.keyboard(' continued')

      const readOutput = () => ({
        interruptedState,
        body: body.toJSON(),
        caption: continuedInput.value,
        focused: document.activeElement === continuedInput,
      })
      expect(readOutput()).toEqual({
        interruptedState: {
          body: `${prefix}\n\nInserted\n![edited](https://image.example.test/photo.png)`,
          caption: 'edited',
          editing: true,
          focused: true,
          interruptedParses: [false],
          parsedBeforeImage: true,
          widgetCount: 1,
        },
        body: `${prefix}\n\nInserted\n![edited continued](https://image.example.test/photo.png)`,
        caption: 'edited continued',
        focused: true,
      })
    } finally {
      interrupter.now.mockRestore()
    }
  })

  it.each([0, 1, 2, 3, 4, 5, 6, 7, 8])(
    'preserves rendered blocks through keystroke %i',
    async (interruptAt) => {
      const source = [
        'top',
        '',
        tableSource,
        '',
        mermaidSource,
        '',
        imageSource,
        '',
        cardLinkSource,
        '',
        'end',
      ].join('\n')
      const interrupter = parseInterrupter(interruptAt)
      const { body, content } = mountMarkdownEditor(
        source,
        [interrupter.extension],
        undefined,
        {
          initialSelection: { anchor: 'top'.length },
          enableBlockMovement: true,
        },
      )
      const view = content ? EditorView.findFromDOM(content) : null
      if (!view || !content)
        throw new Error('The Markdown editor did not mount')
      const toDOM = vi.spyOn(DomWidget.prototype, 'toDOM')

      try {
        await vi.waitUntil(
          () =>
            content.querySelector('svg') !== null &&
            content.querySelectorAll('table').length === 1 &&
            content.querySelector('figure img') !== null &&
            content.querySelector('[data-mdx-card-link]') !== null,
          { timeout: 5_000 },
        )
        const initialRenderCount = toDOM.mock.calls.length
        const initialSvg = content.querySelector('svg')

        await act(async () => {
          view.focus()
          await userEvent.type(view.contentDOM, ' updated')
        })

        const readOutput = () => ({
          body: body.toJSON(),
          diagramCount: content.querySelectorAll('svg').length,
          tableCount: content.querySelectorAll('table').length,
          imageCount: content.querySelectorAll('figure img').length,
          cardLinkCount: content.querySelectorAll('[data-mdx-card-link]')
            .length,
          widgetCount: content.querySelectorAll('.cm-markdown-block-widget')
            .length,
          renderCount: toDOM.mock.calls.length,
          svgReused: content.querySelector('svg') === initialSvg,
          interruptedParses: interrupter.interruptedParses(),
        })
        const expected = {
          body: source.replace('top', 'top updated'),
          diagramCount: 1,
          tableCount: 1,
          imageCount: 1,
          cardLinkCount: 1,
          widgetCount: 4,
          renderCount: initialRenderCount,
          svgReused: true,
          interruptedParses: interruptAt === 0 ? [] : [false],
        }
        expect(readOutput()).toEqual(expected)

        await vi.waitUntil(() => syntaxTreeAvailable(view.state), {
          timeout: 5_000,
        })
        expect(readOutput()).toEqual(expected)
      } finally {
        toDOM.mockRestore()
        interrupter.now.mockRestore()
      }
    },
  )

  it('drops a deleted preview range after an interrupted parse', () => {
    const tail = Array.from({ length: 100 }, () => 'tail').join('\n')
    const source = `intro\n\n${tableSource}\n\n${tail}`
    const interrupter = parseInterrupter(1)
    const { content } = mountMarkdownEditor(source, [interrupter.extension])
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view || !content) throw new Error('The Markdown editor did not mount')
    const tableFrom = source.indexOf(tableSource)
    const tableTo = tableFrom + tableSource.length

    try {
      act(() => {
        view.dispatch({ changes: { from: tableFrom, to: tableTo } })
      })

      const readOutput = () => ({
        interruptedParses: interrupter.interruptedParses(),
        tables: content.querySelectorAll('table').length,
      })
      const expected = {
        interruptedParses: [false],
        tables: 0,
      }
      expect(readOutput()).toEqual(expected)
    } finally {
      interrupter.now.mockRestore()
    }
  })

  it.each([
    { edge: 'start', inserted: '\n' },
    { edge: 'end', inserted: '\n' },
  ])(
    'keeps a table preview after insertion at the $edge boundary',
    async ({ edge, inserted }) => {
      const source = `intro\n\n${tableSource}\n\nend`
      const interrupter = parseInterrupter(1)
      const { body, content } = mountMarkdownEditor(
        source,
        [interrupter.extension],
        undefined,
        { initialSelection: { anchor: source.length } },
      )
      const view = content ? EditorView.findFromDOM(content) : null
      if (!view || !content)
        throw new Error('The Markdown editor did not mount')

      try {
        await vi.waitUntil(() => content.querySelector('table') !== null)
        const tableFrom = source.indexOf(tableSource)
        const tableTo = tableFrom + tableSource.length
        const insertionAt = edge === 'start' ? tableFrom : tableTo

        act(() => {
          view.dispatch({ changes: { from: insertionAt, insert: inserted } })
        })

        const readOutput = () => ({
          body: body.toJSON(),
          interruptedParses: interrupter.interruptedParses(),
          tables: content.querySelectorAll('table').length,
        })
        const expected = {
          body:
            source.slice(0, insertionAt) + inserted + source.slice(insertionAt),
          interruptedParses: [false],
          tables: 1,
        }
        expect(readOutput()).toEqual(expected)
      } finally {
        interrupter.now.mockRestore()
      }
    },
  )

  it('moves a retained table with Alt plus Up while parsing is interrupted', async () => {
    const source = `Before paragraph.\n\n${tableSource}\n\nAfter paragraph.`
    const interrupter = parseInterrupter(1)
    const { body, content } = mountMarkdownEditor(
      source,
      [interrupter.extension],
      undefined,
      {
        initialSelection: { anchor: 0 },
        enableBlockMovement: true,
      },
    )
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view || !content) throw new Error('The Markdown editor did not mount')

    try {
      await vi.waitUntil(() => content.querySelector('table') !== null)
      const initialTableWidget = content
        .querySelector('table')
        ?.closest('.cm-markdown-block-widget')

      act(() => {
        view.dispatch({ changes: { from: 0, insert: 'x' } })
      })

      const table = content.querySelector('table')
      const tableWidget = table?.closest('.cm-markdown-block-widget')
      if (!table || !tableWidget)
        throw new Error('The retained table preview did not mount')
      const parseAvailableBeforeMove = syntaxTreeAvailable(view.state)
      await act(async () => {
        await userEvent.click(table)
        await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}')
      })

      const readOutput = () => ({
        body: body.toJSON(),
        interruptedParses: interrupter.interruptedParses(),
        parseAvailableBeforeMove,
        tableWidgetReused: tableWidget === initialTableWidget,
      })
      expect(readOutput()).toEqual({
        body: `${tableSource}\n\nxBefore paragraph.\n\nAfter paragraph.`,
        interruptedParses: [false],
        parseAvailableBeforeMove: false,
        tableWidgetReused: true,
      })
    } finally {
      interrupter.now.mockRestore()
    }
  })

  it('keeps an image preview below its source while parsing is interrupted', () => {
    const source = `intro\n\n${imageSource}\n\nend`
    const interrupter = parseInterrupter(1)
    const { content } = mountMarkdownEditor(
      source,
      [interrupter.extension],
      undefined,
      { initialSelection: { anchor: source.indexOf('Sample') + 2 } },
    )
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view || !content) throw new Error('The Markdown editor did not mount')
    const toDOM = vi.spyOn(DomWidget.prototype, 'toDOM')
    const initialRenderCount = toDOM.mock.calls.length
    const initialWidget = content.querySelector('.cm-markdown-block-widget')

    try {
      act(() => {
        view.dispatch({ changes: { from: 0, insert: 'x' } })
      })

      const readOutput = () => ({
        interruptedParses: interrupter.interruptedParses(),
        imageCount: content.querySelectorAll('figure img').length,
        sourceVisible: [
          ...content.querySelectorAll<HTMLElement>('.cm-line'),
        ].some((line) => line.textContent === imageSource),
        sameWidget:
          content.querySelector('.cm-markdown-block-widget') === initialWidget,
        renderCount: toDOM.mock.calls.length,
      })
      const expected = {
        interruptedParses: [false],
        imageCount: 1,
        sourceVisible: true,
        sameWidget: true,
        renderCount: initialRenderCount,
      }
      expect(readOutput()).toEqual(expected)
    } finally {
      toDOM.mockRestore()
      interrupter.now.mockRestore()
    }
  })

  it('drops a preview range that becomes excluded during interrupted parsing', () => {
    const source = `intro\n\n${tableSource}\n\n${tableSource}\n\nend`
    const interrupter = parseInterrupter(1)
    let excludeLastTable = false
    const exclusions = blockWidgetExclusionProviders.of((state) => {
      if (!excludeLastTable) return []
      const from = state.doc.toString().lastIndexOf(tableSource)
      return [{ from, to: from + tableSource.length }]
    })
    const { content } = mountMarkdownEditor(source, [
      interrupter.extension,
      exclusions,
    ])
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view || !content) throw new Error('The Markdown editor did not mount')
    excludeLastTable = true

    try {
      act(() => {
        view.dispatch({ changes: { from: 0, insert: 'x' } })
      })

      const readOutput = () => ({
        interruptedParses: interrupter.interruptedParses(),
        tables: content.querySelectorAll('table').length,
      })
      const expected = {
        interruptedParses: [false],
        tables: 1,
      }
      expect(readOutput()).toEqual(expected)
    } finally {
      interrupter.now.mockRestore()
    }
  })

  it('drops a deleted preview range while composition is active', () => {
    const source = `${tableSource}\n\nend`
    const { content } = mountMarkdownEditor(source)
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view || !content) throw new Error('The Markdown editor did not mount')

    act(() => {
      content.dispatchEvent(
        new CompositionEvent('compositionstart', { bubbles: true }),
      )
      view.dispatch({
        changes: { from: 0, to: tableSource.length },
        userEvent: 'input.type.compose',
      })
    })

    const readOutput = () => ({
      tables: content.querySelectorAll('table').length,
    })
    const expected = { tables: 0 }
    expect(readOutput()).toEqual(expected)
  })

  it('shows source when selection enters a retained preview range', () => {
    const source = `intro\n\n${tableSource}\n\nend`
    const interrupter = parseInterrupter(1)
    const { content } = mountMarkdownEditor(
      source,
      [interrupter.extension],
      undefined,
      { initialSelection: { anchor: 0 } },
    )
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view || !content) throw new Error('The Markdown editor did not mount')
    const tableFrom = source.indexOf(tableSource)

    try {
      act(() => {
        view.dispatch({ changes: { from: 0, insert: 'x' } })
        view.dispatch({ selection: { anchor: tableFrom + 3 } })
      })

      const readOutput = () => ({
        interruptedParses: interrupter.interruptedParses(),
        tables: content.querySelectorAll('table').length,
        sourceLines: [...content.querySelectorAll<HTMLElement>('.cm-line')].map(
          (line) => line.textContent,
        ),
      })
      const expected = {
        interruptedParses: [false],
        tables: 0,
        sourceLines: [
          'xintro',
          '',
          '| Feature | Offline |',
          '| :--- | ---: |',
          '| Tables | Yes |',
          '',
          'end',
        ],
      }
      expect(readOutput()).toEqual(expected)
    } finally {
      interrupter.now.mockRestore()
    }
  })
})
