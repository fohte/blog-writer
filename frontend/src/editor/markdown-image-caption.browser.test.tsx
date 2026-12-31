import { isolateHistory } from '@codemirror/commands'
import { forceParsing, syntaxTree } from '@codemirror/language'
import { Transaction } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'

import { mountMarkdownEditor } from '#editor/__tests__/markdown-editor-setup.test'
import { markdownImageCaptionStateField } from '#editor/markdown-image-caption-state'
import { nextFrame } from '#test-support/browser.test-support.test'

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

  it('writes escaped punctuation and Japanese input into only the selected image', async () => {
    const markdown = '![same](https://image.example.test/photo.png)'
    const source = `${markdown}\n\n${markdown}`
    const { body, content } = mountMarkdownEditor(source)
    const inputs = content?.querySelectorAll<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    const firstInput = inputs?.[0]
    const input = inputs?.[1]
    if (!firstInput || !input)
      throw new Error('The image caption inputs did not mount')
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view) throw new Error('The Markdown editor did not mount')

    await userEvent.fill(input, '日本語 [a] \\ <b> & `c`')
    const escapedCaption = '日本語 \\[a\\] \\\\ \\<b\\> \\& \\`c\\`'

    const readOutput = () => ({
      body: body.toJSON(),
      firstCaption: firstInput.value,
      secondCaption: input.value,
    })
    expect(readOutput()).toEqual({
      body: `${markdown}\n\n![${escapedCaption}](https://image.example.test/photo.png)`,
      firstCaption: 'same',
      secondCaption: '日本語 [a] \\ <b> & `c`',
    })
  })

  it('keeps the caret in place while editing within the caption', async () => {
    const source = '![before](https://image.example.test/photo.png)'
    const { body, content } = mountMarkdownEditor(source)
    const input = content?.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!input) throw new Error('The image caption input did not mount')

    await userEvent.fill(input, 'before')
    input.setSelectionRange(3, 3)
    await userEvent.keyboard('XY')

    const readOutput = () => ({
      body: body.toJSON(),
      end: input.selectionEnd,
      start: input.selectionStart,
      value: input.value,
    })
    expect(readOutput()).toEqual({
      body: '![befXYore](https://image.example.test/photo.png)',
      end: 5,
      start: 5,
      value: 'befXYore',
    })
  })

  it('keeps caption editing active when text is inserted at the image start', async () => {
    const markdown = '![before](https://image.example.test/photo.png)'
    const { body, content } = mountMarkdownEditor(markdown)
    const input = content?.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!content || !input)
      throw new Error('The image caption input did not mount')
    const view = EditorView.findFromDOM(content)
    if (!view) throw new Error('The Markdown editor did not mount')
    const activeView = view

    await userEvent.fill(input, 'edited')
    body.insert(0, 'Inserted\n')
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
    const inputFocusedAfterInsertion =
      document.activeElement === continuedInput &&
      continuedInput.value === 'edited'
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
        activeView.state.field(markdownImageCaptionStateField)?.id !==
        undefined,
      focused: document.activeElement === continuedInput,
      inputFocusedAfterInsertion,
      selectionAfterInsertion,
    })
    expect(readOutput()).toEqual({
      body: `Inserted\n![edited 続き](https://image.example.test/photo.png)`,
      caption: 'edited 続き',
      count: 1,
      editing: true,
      focused: true,
      inputFocusedAfterInsertion: true,
      selectionAfterInsertion: { end: 'edited'.length, start: 'edited'.length },
    })
  })

  it('keeps an external caption update when editing continues', async () => {
    const source = '![before](https://image.example.test/photo.png)'
    const { body, content } = mountMarkdownEditor(source)
    const view = content ? EditorView.findFromDOM(content) : null
    const initialInput = content?.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!view || !content || !initialInput)
      throw new Error('The image editor did not mount')

    await userEvent.fill(initialInput, 'local')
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
    const captionEnd = body.toJSON().indexOf('](')
    body.insert(captionEnd, ' remote')
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        resolve()
      })
    })
    const updatedInput = content.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!updatedInput)
      throw new Error('The image caption input did not remain available')
    const remoteState = {
      body: body.toJSON(),
      caption: updatedInput.value,
      focused: document.activeElement === updatedInput,
    }
    await userEvent.keyboard('!')

    const readOutput = () => ({
      body: body.toJSON(),
      caption: updatedInput.value,
      focused: document.activeElement === updatedInput,
      remoteState,
      editing:
        view.state.field(markdownImageCaptionStateField)?.id !== undefined,
    })
    expect(readOutput()).toEqual({
      body: '![local remote!](https://image.example.test/photo.png)',
      caption: 'local remote!',
      focused: true,
      editing: true,
      remoteState: {
        body: '![local remote](https://image.example.test/photo.png)',
        caption: 'local remote',
        focused: true,
      },
    })
  })

  it('keeps the original caption after a temporary blur and refocus', async () => {
    const source = '![before](https://image.example.test/photo.png)'
    const { body, content } = mountMarkdownEditor(source)
    const view = content ? EditorView.findFromDOM(content) : null
    const input = content?.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!view || !input) throw new Error('The image editor did not mount')

    await userEvent.fill(input, 'edited')
    input.blur()
    input.focus()
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        resolve()
      })
    })
    await userEvent.keyboard('{Escape}')

    const readOutput = () => ({
      body: body.toJSON(),
      caption: input.value,
      focused: document.activeElement === view.contentDOM,
      editing: view.state.field(markdownImageCaptionStateField),
    })
    expect(readOutput()).toEqual({
      body: source,
      caption: 'before',
      focused: true,
      editing: null,
    })
  })

  it('keeps the active image separate when a duplicate URL is inserted before it', async () => {
    const source = '![before](https://image.example.test/photo.png)'
    const { body, content } = mountMarkdownEditor(source)
    const view = content ? EditorView.findFromDOM(content) : null
    const input = content?.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!view || !input) throw new Error('The image editor did not mount')

    await userEvent.fill(input, 'edited')
    body.insert(0, '![new](https://image.example.test/photo.png)\n\n')
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        resolve()
      })
    })
    const figures = content?.querySelectorAll<HTMLElement>('figure')
    const captions = content?.querySelectorAll<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    const firstGuide = figures?.[0]?.querySelector<HTMLElement>(
      '[data-caption-guide]',
    )
    const secondGuide = figures?.[1]?.querySelector<HTMLElement>(
      '[data-caption-guide]',
    )
    await userEvent.keyboard(' continued')

    const readOutput = () => ({
      body: body.toJSON(),
      captions: [...(captions ?? [])].map((caption) => caption.value),
      editing:
        view.state.field(markdownImageCaptionStateField)?.id !== undefined,
      firstGuideHidden: firstGuide?.hidden,
      focused: document.activeElement === captions?.[1],
      secondGuideHidden: secondGuide?.hidden,
    })
    expect(readOutput()).toEqual({
      body: `![new](https://image.example.test/photo.png)\n\n![edited continued](https://image.example.test/photo.png)`,
      captions: ['new', 'edited continued'],
      editing: true,
      firstGuideHidden: true,
      focused: true,
      secondGuideHidden: false,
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
    const duringEdit = {
      sourceLines: readSourceLines(),
      firstGuideHidden: firstFigure.querySelector<HTMLElement>(
        '[data-caption-guide]',
      )?.hidden,
      secondGuideHidden: secondFigure.querySelector<HTMLElement>(
        '[data-caption-guide]',
      )?.hidden,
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
      sourceLines: readSourceLines(),
    })
    expect(readOutput()).toEqual({
      activeCaption: null,
      body: `![edited](https://image.example.test/photo.png)\n\n${markdown}`,
      firstCaption: 'edited',
      figuresReused: true,
      duringEdit: {
        sourceLines: [''],
        firstGuideHidden: false,
        secondGuideHidden: true,
      },
      secondCaption: 'before',
      selection: 0,
      sourceLines: ['![editedhttps://image.example.test/photo.png', ''],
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

  it('activates a caption when editing starts outside its image', async () => {
    const source = 'intro\n\n![a](https://image.example.test/a.png)\n\nafter'
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: 2 },
    })
    const view = content ? EditorView.findFromDOM(content) : null
    const initialInput = content?.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!view || !content || !initialInput)
      throw new Error('The image editor did not mount')

    await userEvent.click(initialInput)
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 100)
    })
    const activeInput = content.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!activeInput) throw new Error('The active caption input did not mount')
    const duringEdit = {
      body: body.toJSON(),
      editing:
        view.state.field(markdownImageCaptionStateField)?.id !== undefined,
      focused: document.activeElement === activeInput,
      guideHidden: content.querySelector<HTMLElement>('[data-caption-guide]')
        ?.hidden,
      placeholder: activeInput.placeholder,
    }
    const readOutput = () => ({
      body: body.toJSON(),
      editing:
        view.state.field(markdownImageCaptionStateField)?.id !== undefined,
      duringEdit,
    })
    expect(readOutput()).toEqual({
      body: source,
      editing: true,
      duringEdit: {
        body: source,
        editing: true,
        focused: true,
        guideHidden: false,
        placeholder: '',
      },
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
    const imageUrl = URL.createObjectURL(
      new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'], {
        type: 'image/svg+xml',
      }),
    )
    const tail = Array.from(
      { length: 12_000 },
      (_, index) => `tail ${String(index)}`,
    ).join('\n\n')
    const source = `intro\n\n![snake\\_case &amp; *emphasis*](${imageUrl})\nAfter\n\n${tail}`
    const imageLineEnd = source.indexOf('\n', source.indexOf('!['))
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      forceParseOnMount: false,
      initialSelection: { anchor: source.indexOf('After') },
    })
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view || !content) throw new Error('The image editor did not mount')
    await vi.waitUntil(
      () => content.querySelector('figcaption textarea') !== null,
      { timeout: 5_000 },
    )
    const input = content.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!input) throw new Error('The image editor did not mount')

    try {
      await userEvent.click(input)
      await userEvent.fill(input, 'edited')
      const duringEdit = {
        guideHidden: content.querySelector<HTMLElement>('[data-caption-guide]')
          ?.hidden,
        placeholder: input.placeholder,
      }
      const parsedToAtEscape = syntaxTree(view.state).length
      const partialParseAtEscape = {
        documentIncomplete: parsedToAtEscape < view.state.doc.length,
        imageParsed: parsedToAtEscape >= imageLineEnd,
      }
      await userEvent.keyboard('{Escape}')
      const afterCancel = {
        imageAlt:
          content.querySelector('figure img')?.getAttribute('alt') ?? null,
      }
      forceParsing(view, view.state.doc.length, 5_000)

      const readOutput = () => ({
        afterCancel,
        body: body.toJSON(),
        duringEdit,
        focused: document.activeElement === view.contentDOM,
        inputValue: input.value,
        imageAlt:
          content.querySelector('figure img')?.getAttribute('alt') ?? null,
        partialParseAtEscape,
        selection: view.state.selection.main.head,
      })
      expect(readOutput()).toEqual({
        afterCancel: { imageAlt: 'snake_case &amp; *emphasis*' },
        body: source,
        duringEdit: { guideHidden: false, placeholder: '' },
        focused: true,
        partialParseAtEscape: {
          documentIncomplete: true,
          imageParsed: true,
        },
        inputValue: 'snake_case &amp; *emphasis*',
        imageAlt: 'snake_case &amp; *emphasis*',
        selection: source.indexOf('After'),
      })
    } finally {
      URL.revokeObjectURL(imageUrl)
    }
  })

  it('keeps caption input active when refocusing after a body press without mouseup', async () => {
    const source = '![before](https://image.example.test/photo.png)\nAfter'
    const { body, content } = mountMarkdownEditor(source)
    const view = content ? EditorView.findFromDOM(content) : null
    const input = content?.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!view || !content || !input)
      throw new Error('The image editor did not mount')

    await userEvent.fill(input, 'edited')
    const bodyPosition = body.toJSON().indexOf('After') + 1
    const coords = view.coordsAtPos(bodyPosition)
    if (!coords) throw new Error('The body position did not have coordinates')
    const point = {
      x: (coords.left + coords.right) / 2,
      y: (coords.top + coords.bottom) / 2,
    }
    const target = document.elementFromPoint(point.x, point.y)
    if (!target) throw new Error('The body position has no element')
    target.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: point.x,
        clientY: point.y,
        detail: 1,
      }),
    )
    input.blur()
    await userEvent.click(input)
    await nextFrame()
    await userEvent.keyboard('X')

    const readOutput = () => ({
      active:
        view.state.field(markdownImageCaptionStateField)?.id !== undefined,
      body: body.toJSON(),
      focused: document.activeElement === input,
      value: input.value,
    })
    expect(readOutput()).toEqual({
      active: true,
      body: '![editedX](https://image.example.test/photo.png)\nAfter',
      focused: true,
      value: 'editedX',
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
        detail: 1,
      }),
    )
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 80)
    })
    document.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        clientX: point.x,
        clientY: point.y,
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

  it.each([
    { drag: false, method: 'Shift-click', shiftKey: true },
    { drag: true, method: 'drag', shiftKey: false },
  ])(
    'keeps the selected body range after a $method',
    async ({ drag, shiftKey }) => {
      const source =
        '![before](https://image.example.test/photo.png)\nAfter text'
      const { body, content } = mountMarkdownEditor(source)
      const view = content ? EditorView.findFromDOM(content) : null
      const input = content?.querySelector<HTMLTextAreaElement>(
        'figcaption textarea',
      )
      if (!view || !input) throw new Error('The image editor did not mount')

      await userEvent.fill(input, 'edited')
      const start = body.toJSON().indexOf('After') + 1
      const end = body.toJSON().indexOf('After') + 4
      view.dispatch({ selection: { anchor: start } })
      const downPosition = drag ? start : end
      const downCoords = view.coordsAtPos(downPosition)
      const upCoords = view.coordsAtPos(end)
      if (!downCoords || !upCoords)
        throw new Error('The body position did not have coordinates')
      const downPoint = {
        x: (downCoords.left + downCoords.right) / 2,
        y: (downCoords.top + downCoords.bottom) / 2,
      }
      const upPoint = {
        x: (upCoords.left + upCoords.right) / 2,
        y: (upCoords.top + upCoords.bottom) / 2,
      }
      const target = document.elementFromPoint(downPoint.x, downPoint.y)
      if (!target) throw new Error('The clicked body position has no element')
      target.dispatchEvent(
        new MouseEvent('mousedown', {
          bubbles: true,
          button: 0,
          buttons: 1,
          cancelable: true,
          clientX: downPoint.x,
          clientY: downPoint.y,
          shiftKey,
          detail: 1,
        }),
      )
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 80)
      })
      if (drag)
        document.dispatchEvent(
          new MouseEvent('mousemove', {
            bubbles: true,
            buttons: 1,
            clientX: upPoint.x,
            clientY: upPoint.y,
          }),
        )
      document.dispatchEvent(
        new MouseEvent('mouseup', {
          bubbles: true,
          button: 0,
          clientX: upPoint.x,
          clientY: upPoint.y,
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
        selectionAfterFinish: {
          anchor: view.state.selection.main.anchor,
          head: view.state.selection.main.head,
        },
      })
      expect(readOutput()).toEqual({
        body: '![edited](https://image.example.test/photo.png)\nAfter text',
        focused: true,
        selectionAfterFinish: { anchor: start, head: end },
      })
    },
  )

  it('keeps a collapsed body cursor when a held mouse moves one pixel', async () => {
    const lines = Array.from(
      { length: 8 },
      (_, index) => `Line ${String(index + 1)} body text`,
    )
    const source = `![before](https://image.example.test/photo.png)\n\n${lines.join('\n')}`
    const { body, content } = mountMarkdownEditor(source)
    const view = content ? EditorView.findFromDOM(content) : null
    const input = content?.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!view || !content || !input)
      throw new Error('The image editor did not mount')

    await userEvent.fill(input, 'edited')
    const clickedPosition = body.toJSON().indexOf('Line 4') + 4
    const coords = view.coordsAtPos(clickedPosition)
    if (!coords) throw new Error('The body position did not have coordinates')
    const point = {
      x: coords.left + 1,
      y: (coords.top + coords.bottom) / 2,
    }
    const expectedPosition = view.posAtCoords(point)
    const movedPosition = view.posAtCoords({ x: point.x + 1, y: point.y })
    const target = document.elementFromPoint(point.x, point.y)
    if (!target || expectedPosition === null || movedPosition === null)
      throw new Error('The clicked body position did not resolve')
    if (expectedPosition !== movedPosition)
      throw new Error('The one-pixel movement changed the body position')

    target.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: point.x,
        clientY: point.y,
        detail: 1,
      }),
    )
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 80)
    })
    const heldState = {
      body: body.toJSON(),
      editing:
        view.state.field(markdownImageCaptionStateField)?.id !== undefined,
      inputConnected: input.isConnected,
    }
    document.dispatchEvent(
      new MouseEvent('mousemove', {
        bubbles: true,
        buttons: 1,
        clientX: point.x + 1,
        clientY: point.y,
      }),
    )
    document.dispatchEvent(
      new MouseEvent('mouseup', {
        bubbles: true,
        button: 0,
        clientX: point.x + 1,
        clientY: point.y,
      }),
    )
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        resolve()
      })
    })

    const readOutput = () => ({
      body: body.toJSON(),
      editing: view.state.field(markdownImageCaptionStateField),
      heldState,
      selection: {
        anchor: view.state.selection.main.anchor,
        empty: view.state.selection.main.empty,
        head: view.state.selection.main.head,
      },
    })
    expect(readOutput()).toEqual({
      body: `![edited](https://image.example.test/photo.png)\n\n${lines.join('\n')}`,
      editing: null,
      heldState: {
        body: `![edited](https://image.example.test/photo.png)\n\n${lines.join('\n')}`,
        editing: true,
        inputConnected: true,
      },
      selection: {
        anchor: expectedPosition,
        empty: true,
        head: expectedPosition,
      },
    })
  })

  it('finishes caption editing when the window loses focus during a mouse press', async () => {
    const source = '![before](https://image.example.test/photo.png)\nAfter'
    const { body, content } = mountMarkdownEditor(source)
    const view = content ? EditorView.findFromDOM(content) : null
    const input = content?.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!view || !input) throw new Error('The image editor did not mount')

    await userEvent.fill(input, 'edited')
    const position = body.toJSON().indexOf('After') + 2
    const coords = view.coordsAtPos(position)
    if (!coords) throw new Error('The body position did not have coordinates')
    const point = {
      x: (coords.left + coords.right) / 2,
      y: (coords.top + coords.bottom) / 2,
    }
    const target = document.elementFromPoint(point.x, point.y)
    if (!target) throw new Error('The clicked body position has no element')
    target.dispatchEvent(
      new MouseEvent('mousedown', {
        bubbles: true,
        button: 0,
        buttons: 1,
        cancelable: true,
        clientX: point.x,
        clientY: point.y,
        detail: 1,
      }),
    )
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 80)
    })
    const editingWhileHeld =
      view.state.field(markdownImageCaptionStateField)?.id !== undefined
    window.dispatchEvent(new Event('blur'))
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => {
        resolve()
      })
    })

    const readOutput = () => ({
      body: body.toJSON(),
      editing: view.state.field(markdownImageCaptionStateField),
      editingWhileHeld,
    })
    expect(readOutput()).toEqual({
      body: '![edited](https://image.example.test/photo.png)\nAfter',
      editing: null,
      editingWhileHeld: true,
    })
  })

  it('finishes caption editing when focus leaves the editor', async () => {
    const source = '![before](https://image.example.test/photo.png)\nAfter'
    const { body, content } = mountMarkdownEditor(source)
    const view = content ? EditorView.findFromDOM(content) : null
    const input = content?.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
    if (!view || !input) throw new Error('The image editor did not mount')
    const outside = document.createElement('button')
    document.body.append(outside)

    try {
      await userEvent.fill(input, 'edited')
      outside.focus()
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          resolve()
        })
      })

      const readOutput = () => ({
        body: body.toJSON(),
        focusedOutside: document.activeElement === outside,
        editing: view.state.field(markdownImageCaptionStateField),
        selection: view.state.selection.main.head,
      })
      expect(readOutput()).toEqual({
        body: '![edited](https://image.example.test/photo.png)\nAfter',
        focusedOutside: true,
        editing: null,
        selection: '![edited](https://image.example.test/photo.png)\n'.length,
      })
    } finally {
      outside.remove()
    }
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

  it('renders a caption for each Markdown image but not for an HTML image in a grid', () => {
    const source = [
      'intro',
      '',
      '<ImageGrid>',
      '![first](https://image.example.test/first.png)',
      '<img src="https://image.example.test/html.png" />',
      '![](https://image.example.test/second.png)',
      '</ImageGrid>',
      '',
      'after',
    ].join('\n')
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: 2 },
    })

    const readOutput = () => ({
      body: body.toJSON(),
      captions: Array.from(
        content?.querySelectorAll<HTMLTextAreaElement>(
          '.cm-markdown-block-widget figure figcaption textarea',
        ) ?? [],
        (input) => input.value,
      ),
    })
    expect(readOutput()).toEqual({
      body: source,
      captions: ['first', ''],
    })
  })

  it('edits only the selected image caption in a grid and keeps the input mounted', async () => {
    const source = [
      '<ImageGrid>',
      '![same](https://image.example.test/same.png)',
      '![same](https://image.example.test/same.png)',
      '</ImageGrid>',
      '',
      'after',
    ].join('\n')
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: source.indexOf('after') },
    })
    if (!content) throw new Error('The image editor did not mount')
    const inputs = content.querySelectorAll<HTMLTextAreaElement>(
      '.cm-markdown-block-widget figure figcaption textarea',
    )
    const firstInput = inputs[0]
    const input = inputs[1]
    const view = EditorView.findFromDOM(content)
    if (!firstInput || !input || !view)
      throw new Error('The image grid captions did not mount')

    await userEvent.fill(input, '日本語 [a] \\')
    const updatedInput = content.querySelectorAll<HTMLTextAreaElement>(
      '.cm-markdown-block-widget figure figcaption textarea',
    )[1]

    const readOutput = () => ({
      active: view.state.field(markdownImageCaptionStateField)?.id ?? null,
      body: body.toJSON(),
      firstCaption: firstInput.value,
      inputPreserved: updatedInput === input,
      secondCaption: updatedInput?.value ?? null,
    })
    expect(readOutput()).toEqual({
      active: 'image-caption:https://image.example.test/same.png:1',
      body: [
        '<ImageGrid>',
        '![same](https://image.example.test/same.png)',
        '![日本語 \\[a\\] \\\\](https://image.example.test/same.png)',
        '</ImageGrid>',
        '',
        'after',
      ].join('\n'),
      firstCaption: 'same',
      inputPreserved: true,
      secondCaption: '日本語 [a] \\',
    })
  })

  it('switches between grid captions without losing either input or its text', async () => {
    const source = [
      '<ImageGrid>',
      '![first](https://image.example.test/first.png)',
      '![second](https://image.example.test/second.png)',
      '</ImageGrid>',
      '',
      'after',
    ].join('\n')
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: source.indexOf('after') },
    })
    const inputs = content?.querySelectorAll<HTMLTextAreaElement>(
      '.cm-markdown-block-widget figure figcaption textarea',
    )
    const firstInput = inputs?.[0]
    const secondInput = inputs?.[1]
    const view = content ? EditorView.findFromDOM(content) : null
    if (!firstInput || !secondInput || !view)
      throw new Error('The grid caption inputs did not mount')

    await userEvent.fill(firstInput, 'edited first')
    await userEvent.click(secondInput)
    await nextFrame()
    await userEvent.fill(secondInput, 'edited second')

    const readOutput = () => ({
      active: view.state.field(markdownImageCaptionStateField)?.id ?? null,
      body: body.toJSON(),
      firstInputPreserved: firstInput.isConnected,
      firstValue: firstInput.value,
      focusedSecond: document.activeElement === secondInput,
      secondInputPreserved: secondInput.isConnected,
      secondValue: secondInput.value,
    })
    expect(readOutput()).toEqual({
      active: 'image-caption:https://image.example.test/second.png:0',
      body: [
        '<ImageGrid>',
        '![edited first](https://image.example.test/first.png)',
        '![edited second](https://image.example.test/second.png)',
        '</ImageGrid>',
        '',
        'after',
      ].join('\n'),
      firstInputPreserved: true,
      firstValue: 'edited first',
      focusedSecond: true,
      secondInputPreserved: true,
      secondValue: 'edited second',
    })
  })

  it('updates only one occurrence when the same image appears outside and inside grids', async () => {
    const image = '![same](https://image.example.test/same.png)'
    const source = [
      'intro',
      image,
      '<ImageGrid>',
      image,
      image,
      '</ImageGrid>',
      image,
    ].join('\n')
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: 2 },
    })
    if (!content) throw new Error('The image editor did not mount')
    const inputs = content.querySelectorAll<HTMLTextAreaElement>(
      '.cm-markdown-block-widget figure figcaption textarea',
    )
    const input = inputs[2]
    if (!input) throw new Error('The repeated image caption did not mount')

    await userEvent.fill(input, 'grid image')

    const readOutput = () => ({
      body: body.toJSON(),
      captions: Array.from(inputs, (captionInput) => captionInput.value),
    })
    expect(readOutput()).toEqual({
      body: [
        'intro',
        image,
        '<ImageGrid>',
        image,
        '![grid image](https://image.example.test/same.png)',
        '</ImageGrid>',
        image,
      ].join('\n'),
      captions: ['same', 'same', 'grid image', 'same'],
    })
  })

  it('deletes a grid caption from only its image syntax', async () => {
    const source = [
      '<ImageGrid>',
      '![remove me](https://image.example.test/remove.png)',
      '![keep me](https://image.example.test/keep.png)',
      '</ImageGrid>',
      '',
      'after',
    ].join('\n')
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: source.indexOf('after') },
    })
    if (!content) throw new Error('The image editor did not mount')
    const input = content.querySelectorAll<HTMLTextAreaElement>(
      '.cm-markdown-block-widget figure figcaption textarea',
    )[0]
    if (!input) throw new Error('The grid caption input did not mount')

    await userEvent.fill(input, '')

    const readOutput = () => ({
      body: body.toJSON(),
      captions: Array.from(
        content.querySelectorAll<HTMLTextAreaElement>(
          '.cm-markdown-block-widget figure figcaption textarea',
        ),
        (captionInput) => captionInput.value,
      ),
    })
    expect(readOutput()).toEqual({
      body: [
        '<ImageGrid>',
        '![](https://image.example.test/remove.png)',
        '![keep me](https://image.example.test/keep.png)',
        '</ImageGrid>',
        '',
        'after',
      ].join('\n'),
      captions: ['', 'keep me'],
    })
  })

  it('undoes and redoes a grid caption edit without changing another image', async () => {
    const source = [
      '<ImageGrid>',
      '![first](https://image.example.test/first.png)',
      '![second](https://image.example.test/second.png)',
      '</ImageGrid>',
      '',
      'after',
    ].join('\n')
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: source.indexOf('after') },
    })
    if (!content) throw new Error('The image editor did not mount')
    const input = content.querySelectorAll<HTMLTextAreaElement>(
      '.cm-markdown-block-widget figure figcaption textarea',
    )[1]
    if (!input) throw new Error('The grid caption input did not mount')

    await userEvent.fill(input, 'edited')
    const modifier = navigator.platform.includes('Mac') ? 'Meta' : 'Control'
    await userEvent.keyboard(`{${modifier}>}z{/${modifier}}`)
    const afterUndo = body.toJSON()
    if (modifier === 'Meta')
      await userEvent.keyboard('{Meta>}{Shift>}z{/Shift}{/Meta}')
    else await userEvent.keyboard('{Control>}y{/Control}')

    const readOutput = () => ({
      afterRedo: body.toJSON(),
      afterUndo,
      captions: Array.from(
        content.querySelectorAll<HTMLTextAreaElement>(
          '.cm-markdown-block-widget figure figcaption textarea',
        ),
        (captionInput) => captionInput.value,
      ),
    })
    expect(readOutput()).toEqual({
      afterRedo: [
        '<ImageGrid>',
        '![first](https://image.example.test/first.png)',
        '![edited](https://image.example.test/second.png)',
        '</ImageGrid>',
        '',
        'after',
      ].join('\n'),
      afterUndo: source,
      captions: ['first', 'edited'],
    })
  })

  it('moves the editor cursor past the grid when a caption edit finishes', async () => {
    const source = [
      '<ImageGrid>',
      '![first](https://image.example.test/first.png)',
      '![second](https://image.example.test/second.png)',
      '</ImageGrid>',
      'after',
    ].join('\n')
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: source.indexOf('after') },
    })
    const view = content ? EditorView.findFromDOM(content) : null
    const input = content?.querySelectorAll<HTMLTextAreaElement>(
      '.cm-markdown-block-widget figure figcaption textarea',
    )[1]
    if (!input || !view) throw new Error('The grid caption input did not mount')

    await userEvent.fill(input, 'edited')
    await userEvent.keyboard('{Enter}')

    const readOutput = () => ({
      active: view.state.field(markdownImageCaptionStateField),
      body: body.toJSON(),
      focused: document.activeElement === view.contentDOM,
      selection: view.state.selection.main.head,
    })
    expect(readOutput()).toEqual({
      active: null,
      body: [
        '<ImageGrid>',
        '![first](https://image.example.test/first.png)',
        '![edited](https://image.example.test/second.png)',
        '</ImageGrid>',
        'after',
      ].join('\n'),
      focused: true,
      selection: body.toJSON().indexOf('after'),
    })
  })

  it('restores a grid caption on Escape and moves the cursor past the closing tag', async () => {
    const source = [
      'intro',
      '',
      '<ImageGrid>',
      '![first](https://image.example.test/first.png)',
      '![second](https://image.example.test/second.png)',
      '</ImageGrid>',
      'after',
    ].join('\n')
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: 2 },
    })
    const view = content ? EditorView.findFromDOM(content) : null
    const input = content?.querySelectorAll<HTMLTextAreaElement>(
      '.cm-markdown-block-widget figure figcaption textarea',
    )[1]
    if (!input || !view) throw new Error('The grid caption input did not mount')

    await userEvent.fill(input, 'edited')
    await userEvent.keyboard('{Escape}')

    const readOutput = () => ({
      active: view.state.field(markdownImageCaptionStateField),
      body: body.toJSON(),
      caption: input.value,
      focused: document.activeElement === view.contentDOM,
      selection: view.state.selection.main.head,
    })
    expect(readOutput()).toEqual({
      active: null,
      body: source,
      caption: 'second',
      focused: true,
      selection: source.indexOf('after'),
    })
  })

  it('keeps a grid caption open for Enter and Escape during IME composition', async () => {
    const source = [
      '<ImageGrid>',
      '![before](https://image.example.test/before.png)',
      '</ImageGrid>',
      '',
      'after',
    ].join('\n')
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: source.indexOf('after') },
    })
    const view = content ? EditorView.findFromDOM(content) : null
    const input = content?.querySelector<HTMLTextAreaElement>(
      '.cm-markdown-block-widget figure figcaption textarea',
    )
    if (!input || !view) throw new Error('The grid caption input did not mount')

    await userEvent.fill(input, 'にほんご')
    const enter = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      isComposing: true,
      key: 'Enter',
    })
    const escape = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      isComposing: true,
      key: 'Escape',
    })
    input.dispatchEvent(enter)
    input.dispatchEvent(escape)

    const readOutput = () => ({
      active: view.state.field(markdownImageCaptionStateField)?.id ?? null,
      body: body.toJSON(),
      enterDefaultPrevented: enter.defaultPrevented,
      escapeDefaultPrevented: escape.defaultPrevented,
      focused: document.activeElement === input,
      value: input.value,
    })
    expect(readOutput()).toEqual({
      active: 'image-caption:https://image.example.test/before.png:0',
      body: [
        '<ImageGrid>',
        '![にほんご](https://image.example.test/before.png)',
        '</ImageGrid>',
        '',
        'after',
      ].join('\n'),
      enterDefaultPrevented: false,
      escapeDefaultPrevented: false,
      focused: true,
      value: 'にほんご',
    })
  })

  it('keeps the grid caption focused while parsing a long article is incomplete', async () => {
    const imageGrid = [
      '<ImageGrid>',
      '![before](https://image.example.test/before.png)',
      '![other](https://image.example.test/other.png)',
      '</ImageGrid>',
    ].join('\n')
    const tail = Array.from(
      { length: 12_000 },
      (_, index) => `tail ${String(index)}`,
    ).join('\n\n')
    const source = `intro\n\n${imageGrid}\nAfter\n\n${tail}`
    const imageLineEnd = source.indexOf('\n', source.indexOf('![before'))
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      forceParseOnMount: false,
      initialSelection: { anchor: source.indexOf('After') },
    })
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view || !content) throw new Error('The image editor did not mount')
    await vi.waitUntil(
      () =>
        content.querySelector(
          '.cm-markdown-block-widget .grid figcaption textarea',
        ) !== null,
      { timeout: 5_000 },
    )
    const input = content.querySelector<HTMLTextAreaElement>(
      '.cm-markdown-block-widget .grid figcaption textarea',
    )
    if (!input) throw new Error('The grid caption input did not mount')

    await userEvent.click(input)
    await userEvent.fill(input, 'edited 日本語')
    const parsedTo = syntaxTree(view.state).length
    const duringEdit = {
      documentIncomplete: parsedTo < view.state.doc.length,
      focused: document.activeElement === input,
      gridParsed: parsedTo >= imageLineEnd,
      value: input.value,
    }
    body.insert(0, '![outside](https://image.example.test/before.png)\n')
    await nextFrame()
    const continuedInput = content.querySelector<HTMLTextAreaElement>(
      '.cm-markdown-block-widget .grid figcaption textarea',
    )
    if (!continuedInput)
      throw new Error('The grid caption input did not remain mounted')
    await userEvent.keyboard('!')

    const readOutput = () => ({
      body: body.toJSON(),
      duringEdit,
      inputConnected: input.isConnected,
      inputPreserved: continuedInput === input,
      value: continuedInput.value,
    })
    expect(readOutput()).toEqual({
      body: `![outside](https://image.example.test/before.png)\nintro\n\n<ImageGrid>\n![edited 日本語!](https://image.example.test/before.png)\n![other](https://image.example.test/other.png)\n</ImageGrid>\nAfter\n\n${tail}`,
      duringEdit: {
        documentIncomplete: true,
        focused: true,
        gridParsed: true,
        value: 'edited 日本語',
      },
      inputConnected: true,
      inputPreserved: true,
      value: 'edited 日本語!',
    })
  })
})
