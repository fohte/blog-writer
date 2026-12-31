import { isolateHistory } from '@codemirror/commands'
import { forceParsing } from '@codemirror/language'
import { Transaction } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { act } from 'react'
import { describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'

import { mountMarkdownEditor } from '#editor/__tests__/markdown-editor-setup.test'
import { markdownImageCaptionStateField } from '#editor/markdown-image-caption-state'

describe('Markdown image captions', () => {
  it('renders the caption and uses the image URL when the caption contains a URL', () => {
    const source =
      '![A caption with https://caption.example.test/path](https://image.example.test/photo.png)'
    const { body, content } = mountMarkdownEditor(source)

    const readOutput = () => ({
      body: body.toJSON(),
      caption:
        content?.querySelector<HTMLTextAreaElement>('figcaption textarea')
          ?.value ?? null,
      imageUrl:
        content?.querySelector('figure img')?.getAttribute('src') ?? null,
    })
    expect(readOutput()).toEqual({
      body: source,
      caption: 'A caption with https://caption.example.test/path',
      imageUrl: 'https://image.example.test/photo.png',
    })
  })

  it('keeps caption editing active when text is inserted at the image start', async () => {
    const markdown = '![same](https://image.example.test/photo.png)'
    const source = `${markdown}\n\n${markdown}`
    const { body, content } = mountMarkdownEditor(source)
    const inputs = content?.querySelectorAll<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    const input = inputs?.[1]
    if (!input) throw new Error('The second image caption input did not mount')
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view) throw new Error('The Markdown editor did not mount')

    await userEvent.fill(input, '日本語 [a] \\ <b> & `c`')
    const escapedCaption = '日本語 \\[a\\] \\\\ \\<b\\> \\& \\`c\\`'
    body.insert(source.lastIndexOf(markdown), 'Inserted\n')
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        resolve()
      })
    })
    const continuedInput = content?.querySelectorAll<HTMLTextAreaElement>(
      'figcaption textarea',
    )[1]
    if (!continuedInput)
      throw new Error('The image caption input did not remain available')
    const inputFocusedAfterInsertion =
      document.activeElement === continuedInput &&
      continuedInput.value === '日本語 [a] \\ <b> & `c`'
    const selectionAfterInsertion = {
      end: continuedInput.selectionEnd,
      start: continuedInput.selectionStart,
    }
    await userEvent.keyboard(' 続き')

    const readOutput = () => ({
      body: body.toJSON(),
      caption: continuedInput.value,
      count: content.querySelectorAll('figure').length,
      editing:
        view.state.field(markdownImageCaptionStateField)?.id !== undefined,
      focused: document.activeElement === continuedInput,
      inputFocusedAfterInsertion,
      selectionAfterInsertion,
    })
    expect(readOutput()).toEqual({
      body: `${markdown}\n\nInserted\n![${escapedCaption} 続き](https://image.example.test/photo.png)`,
      caption: '日本語 [a] \\ <b> & `c` 続き',
      count: 2,
      editing: true,
      focused: true,
      inputFocusedAfterInsertion: true,
      selectionAfterInsertion: {
        end: '日本語 [a] \\ <b> & `c`'.length,
        start: '日本語 [a] \\ <b> & `c`'.length,
      },
    })
  })

  it('writes captions for images with leading indentation', async () => {
    const source = '  ![before](https://image.example.test/photo.png)'
    const { body, content } = mountMarkdownEditor(source)
    const input = content?.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!input) throw new Error('The image caption input did not mount')

    await userEvent.fill(input, 'edited')

    const readOutput = () => ({
      body: body.toJSON(),
      caption: input.value,
    })
    expect(readOutput()).toEqual({
      body: '  ![edited](https://image.example.test/photo.png)',
      caption: 'edited',
    })
  })

  it('keeps duplicate image widgets separate and reuses them after editing', async () => {
    const markdown = '![before](https://image.example.test/photo.png)'
    const source = `${markdown}\n\n${markdown}`
    const { body, content } = mountMarkdownEditor(source)
    const view = content ? EditorView.findFromDOM(content) : null
    const figures = content?.querySelectorAll('figure')
    const inputs = content?.querySelectorAll<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    const firstFigure = figures?.[0]
    const secondFigure = figures?.[1]
    const firstInput = inputs?.[0]
    const secondInput = inputs?.[1]
    if (!view || !firstFigure || !secondFigure || !firstInput || !secondInput)
      throw new Error('The duplicate image previews did not mount')

    await userEvent.fill(firstInput, 'edited')
    const readSourceLines = () =>
      [...(content?.querySelectorAll<HTMLElement>('.cm-line') ?? [])].map(
        (line) => {
          const clone = line.cloneNode(true)
          if (clone instanceof HTMLElement) {
            clone
              .querySelectorAll('.cm-markdown-block-widget')
              .forEach((widget) => {
                widget.remove()
              })
          }
          return clone.textContent ?? ''
        },
      )
    const isImageSourceVisible = () => {
      const sourceLines = readSourceLines()
      return sourceLines.some((line) => line.includes('![edited'))
    }
    const duringEdit = {
      firstGuideHidden: firstFigure.querySelector<HTMLElement>(
        '[data-caption-guide]',
      )?.hidden,
      secondGuideHidden: secondFigure.querySelector<HTMLElement>(
        '[data-caption-guide]',
      )?.hidden,
      sourceVisible: isImageSourceVisible(),
    }
    await userEvent.keyboard('{Enter}')
    const figuresAfterFinish = content?.querySelectorAll('figure')
    const figuresReused =
      figuresAfterFinish?.[0] === firstFigure &&
      figuresAfterFinish[1] === secondFigure
    view.dispatch({ selection: { anchor: 0 } })
    const readOutput = () => ({
      activeCaption: view.state.field(markdownImageCaptionStateField),
      body: body.toJSON(),
      firstCaption: firstInput.value,
      figuresReused,
      duringEdit,
      secondCaption: secondInput.value,
      selection: view.state.selection.main.head,
      sourceVisible: isImageSourceVisible(),
    })
    expect(readOutput()).toEqual({
      activeCaption: null,
      body: `![edited](https://image.example.test/photo.png)\n\n${markdown}`,
      firstCaption: 'edited',
      figuresReused: true,
      duringEdit: {
        firstGuideHidden: false,
        secondGuideHidden: true,
        sourceVisible: false,
      },
      secondCaption: 'before',
      selection: 0,
      sourceVisible: true,
    })
  })

  it('moves the body cursor to the image line end when focusing its caption', async () => {
    const source =
      'Introductory text\n\n![before](https://image.example.test/photo.png)\nAfter'
    const { content } = mountMarkdownEditor(source)
    const view = content ? EditorView.findFromDOM(content) : null
    const input = content?.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!input || !view) throw new Error('The image editor did not mount')

    await userEvent.click(input)

    const readOutput = () => ({
      focused: document.activeElement === input,
      selection: view.state.selection.main.head,
    })
    expect(readOutput()).toEqual({
      focused: true,
      selection: source.indexOf('\nAfter'),
    })
  })

  it('restores the edited caption when undoing and redoing image insertion', async () => {
    const source = '![before](https://image.example.test/photo.png)'
    const { body, content } = mountMarkdownEditor('')
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view) throw new Error('The Markdown editor did not mount')

    act(() => {
      view.dispatch({
        changes: { from: 0, insert: source },
        annotations: [
          Transaction.userEvent.of('input.type'),
          isolateHistory.of('full'),
        ],
      })
      forceParsing(view, view.state.doc.length, Infinity)
    })
    const input = content?.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!input) throw new Error('The inserted image caption did not mount')

    await userEvent.fill(input, 'edited')
    const modifier = navigator.platform.includes('Mac') ? 'Meta' : 'Control'
    await userEvent.keyboard(`{${modifier}>}z{/${modifier}}`)
    await userEvent.keyboard(`{${modifier}>}z{/${modifier}}`)
    const afterUndo = {
      activeCaption: view.state.field(markdownImageCaptionStateField),
      body: body.toJSON(),
      focused: document.activeElement === view.contentDOM,
      inputConnected: input.isConnected,
    }
    if (modifier === 'Meta')
      await userEvent.keyboard('{Meta>}{Shift>}z{/Shift}{/Meta}')
    else await userEvent.keyboard('{Control>}y{/Control}')
    if (modifier === 'Meta')
      await userEvent.keyboard('{Meta>}{Shift>}z{/Shift}{/Meta}')
    else await userEvent.keyboard('{Control>}y{/Control}')

    const readOutput = () => ({
      afterUndo,
      afterRedo: body.toJSON(),
      restoredCaption:
        content?.querySelector<HTMLTextAreaElement>('figcaption textarea')
          ?.value ?? null,
    })
    expect(readOutput()).toEqual({
      afterUndo: {
        activeCaption: null,
        body: '',
        focused: true,
        inputConnected: false,
      },
      afterRedo: '![edited](https://image.example.test/photo.png)',
      restoredCaption: 'edited',
    })
  })

  it('undoes and redoes caption edits without losing input focus', async () => {
    const markdown = '![before](https://image.example.test/photo.png)'
    const source = `${markdown}\n\n${markdown}`
    const { body, content } = mountMarkdownEditor(source)
    const inputs = content?.querySelectorAll<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    const input = inputs?.[1]
    if (!input) throw new Error('The image caption input did not mount')

    await userEvent.fill(input, 'after')
    const modifier = navigator.platform.includes('Mac') ? 'Meta' : 'Control'
    await userEvent.keyboard(`{${modifier}>}z{/${modifier}}`)
    const afterUndo = { body: body.toJSON(), value: input.value }
    if (modifier === 'Meta')
      await userEvent.keyboard('{Meta>}{Shift>}z{/Shift}{/Meta}')
    else await userEvent.keyboard('{Control>}y{/Control}')

    const readOutput = () => ({
      afterUndo,
      afterRedo: body.toJSON(),
      focused: document.activeElement === input,
      value: input.value,
    })
    expect(readOutput()).toEqual({
      afterUndo: { body: `${markdown}\n\n${markdown}`, value: 'before' },
      afterRedo: `${markdown}\n\n![after](https://image.example.test/photo.png)`,
      focused: true,
      value: 'after',
    })
  })

  it('restores the original caption and moves the cursor to the next line on Escape', async () => {
    const source =
      '![snake\\_case &amp; *emphasis*](https://image.example.test/photo.png)\nAfter'
    const { body, content } = mountMarkdownEditor(source)
    const view = content ? EditorView.findFromDOM(content) : null
    const input = content?.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!input || !view) throw new Error('The image editor did not mount')

    await userEvent.fill(input, 'edited')
    await userEvent.keyboard('{Escape}')

    const readOutput = () => ({
      body: body.toJSON(),
      focused: document.activeElement === view.contentDOM,
      inputValue: input.value,
      selection: view.state.selection.main.head,
    })
    expect(readOutput()).toEqual({
      body: source,
      focused: true,
      inputValue: 'snake_case &amp; *emphasis*',
      selection: source.indexOf('After'),
    })
  })

  it('commits the caption and moves the editor cursor on Enter', async () => {
    const source = '![before](https://image.example.test/photo.png)\nAfter'
    const { body, content } = mountMarkdownEditor(source)
    const view = content ? EditorView.findFromDOM(content) : null
    const input = content?.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!input || !view) throw new Error('The image editor did not mount')

    await userEvent.fill(input, 'edited')
    await userEvent.keyboard('{Enter}')

    const readOutput = () => ({
      body: body.toJSON(),
      focused: document.activeElement === view.contentDOM,
      selection: view.state.selection.main.head,
    })
    expect(readOutput()).toEqual({
      body: '![edited](https://image.example.test/photo.png)\nAfter',
      focused: true,
      selection: '![edited](https://image.example.test/photo.png)\n'.length,
    })
  })

  it('keeps a collapsed cursor at the clicked body position after editing', async () => {
    const source = '![before](https://image.example.test/photo.png)\nAfter'
    const { body, content } = mountMarkdownEditor(source)
    const view = content ? EditorView.findFromDOM(content) : null
    const input = content?.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!input || !view) throw new Error('The image editor did not mount')

    await userEvent.fill(input, 'edited caption')
    const expectedPosition = body.toJSON().indexOf('After') + 2
    const coords = view.coordsAtPos(expectedPosition)
    if (!coords) throw new Error('The body position did not have coordinates')
    const point = {
      x: (coords.left + coords.right) / 2,
      y: (coords.top + coords.bottom) / 2,
    }
    const downTarget = document.elementFromPoint(point.x, point.y)
    if (!downTarget) throw new Error('The clicked body position has no element')
    downTarget.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: point.x,
        clientY: point.y,
      }),
    )
    window.dispatchEvent(
      new MouseEvent('mousemove', {
        bubbles: true,
        buttons: 1,
        clientX: point.x + 2,
        clientY: point.y + 2,
      }),
    )
    window.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        clientX: point.x + 2,
        clientY: point.y + 2,
      }),
    )
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        resolve()
      })
    })

    const readOutput = () => ({
      body: body.toJSON(),
      focused: document.activeElement === view.contentDOM,
      inputValue: input.value,
      selection: {
        anchor: view.state.selection.main.anchor,
        head: view.state.selection.main.head,
      },
    })
    expect(readOutput()).toEqual({
      body: '![edited caption](https://image.example.test/photo.png)\nAfter',
      focused: true,
      inputValue: 'edited caption',
      selection: { anchor: expectedPosition, head: expectedPosition },
    })
  })

  it('deletes the caption from the image syntax when the field is cleared', async () => {
    const source = '![remove me](https://image.example.test/photo.png)'
    const { body, content } = mountMarkdownEditor(source)
    const input = content?.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!input) throw new Error('The image caption input did not mount')

    await userEvent.fill(input, '')

    const readOutput = () => ({
      body: body.toJSON(),
      caption: input.value,
    })
    expect(readOutput()).toEqual({
      body: '![](https://image.example.test/photo.png)',
      caption: '',
    })
  })

  it('leaves the caption editor open when Enter is part of IME composition', async () => {
    const source = '![before](https://image.example.test/photo.png)'
    const { body, content } = mountMarkdownEditor(source)
    const input = content?.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!input) throw new Error('The image caption input did not mount')

    await userEvent.fill(input, 'にほんご')
    const enter = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      isComposing: true,
      key: 'Enter',
    })
    input.dispatchEvent(enter)
    const escape = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      isComposing: true,
      key: 'Escape',
    })
    input.dispatchEvent(escape)
    const safariEnter = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Enter',
    })
    Object.defineProperty(safariEnter, 'keyCode', { value: 229 })
    input.dispatchEvent(safariEnter)

    const readOutput = () => ({
      body: body.toJSON(),
      defaultPrevented: enter.defaultPrevented,
      escapeDefaultPrevented: escape.defaultPrevented,
      focused: document.activeElement === input,
      safariDefaultPrevented: safariEnter.defaultPrevented,
      value: input.value,
    })
    expect(readOutput()).toEqual({
      body: '![にほんご](https://image.example.test/photo.png)',
      defaultPrevented: false,
      escapeDefaultPrevented: false,
      focused: true,
      safariDefaultPrevented: false,
      value: 'にほんご',
    })
  })

  it('keeps the caption field and updates failed image Markdown when its caption changes', async () => {
    const source = '![A useful caption](https://image.example.test/missing.png)'
    const { body, content } = mountMarkdownEditor(source)
    const image = content?.querySelector<HTMLImageElement>('figure img')
    if (!image) throw new Error('The image preview did not mount')

    image.dispatchEvent(new Event('error'))
    const input = content?.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!input) throw new Error('The failed image caption did not mount')
    await userEvent.fill(input, 'Edited caption')

    const readOutput = () => ({
      body: body.toJSON(),
      caption: input.value,
      fallback: content?.querySelector('figure code')?.textContent ?? null,
    })
    expect(readOutput()).toEqual({
      body: '![Edited caption](https://image.example.test/missing.png)',
      caption: 'Edited caption',
      fallback: '![Edited caption](https://image.example.test/missing.png)',
    })
  })
})
