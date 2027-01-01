import { syntaxTree } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { mountMarkdownEditor } from '#editor/__tests__/markdown-editor-setup.test'
import { markdownImageCaptionStateField } from '#editor/markdown-image-caption-state'
import { nextFrame } from '#test-support/browser.test-support.test'

describe('ImageGrid image captions', () => {
  function interruptParsingDuring(action: () => void) {
    const originalNow = Date.now.bind(Date)
    let calls = 0
    const dateNow = vi.spyOn(Date, 'now').mockImplementation(() => {
      return originalNow() + ++calls * 1_000
    })
    try {
      action()
    } finally {
      dateNow.mockRestore()
    }
  }

  function dispatchCaptionInput(input: HTMLTextAreaElement, value: string) {
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }

  function hasImageAt(view: EditorView, from: number) {
    const cursor = syntaxTree(view.state).cursor()
    while (cursor.next()) {
      if (cursor.name === 'Image' && cursor.from === from) return true
    }
    return false
  }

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

  it('updates the second grid caption after parsing stops during the first edit', () => {
    const tail = Array.from(
      { length: 1_000 },
      (_, index) => `paragraph ${String(index)}`,
    ).join('\n\n')
    const source = [
      'intro',
      '',
      '<ImageGrid>',
      '![first](https://image.example.test/first.png)',
      '![second](https://image.example.test/second.png)',
      '</ImageGrid>',
      '',
      tail,
    ].join('\n')
    const secondImageFrom = source.indexOf('![second]')
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: source.indexOf('<ImageGrid>') - 1 },
    })
    if (!content) throw new Error('The image grid did not mount')
    const inputs = content.querySelectorAll<HTMLTextAreaElement>(
      '.cm-markdown-block-widget figure figcaption textarea',
    )
    const firstInput = inputs[0]
    const secondInput = inputs[1]
    const view = EditorView.findFromDOM(content)
    if (!firstInput || !secondInput || !view)
      throw new Error('The grid caption inputs did not mount')

    firstInput.focus()
    interruptParsingDuring(() => {
      dispatchCaptionInput(firstInput, 'edited first')
    })
    const secondImageWasUnparsed = !hasImageAt(view, secondImageFrom + 7)
    secondInput.focus()
    dispatchCaptionInput(secondInput, 'edited second')

    const readOutput = () => ({
      body: body.toJSON(),
      firstCaption: firstInput.value,
      focused: document.activeElement === secondInput,
      secondCaption: secondInput.value,
      secondImageWasUnparsed,
    })
    expect(readOutput()).toEqual({
      body: [
        'intro',
        '',
        '<ImageGrid>',
        '![edited first](https://image.example.test/first.png)',
        '![edited second](https://image.example.test/second.png)',
        '</ImageGrid>',
        '',
        tail,
      ].join('\n'),
      firstCaption: 'edited first',
      focused: true,
      secondCaption: 'edited second',
      secondImageWasUnparsed: true,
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

  it('keeps a focused grid caption visible without scrolling', async () => {
    const style = document.createElement('style')
    onTestFinished(async () => {
      style.remove()
      await page.viewport(1280, 800)
    })
    await page.viewport(390, 420)
    const source = [
      'intro',
      '',
      '<ImageGrid>',
      '![first](data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20width=%22240%22%20height=%22160%22/%3E)',
      '![second](data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20width=%22240%22%20height=%22160%22/%3E)',
      '![third](data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20width=%22240%22%20height=%22160%22/%3E)',
      '</ImageGrid>',
      '',
      'after',
    ].join('\n')
    const { content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: source.indexOf('after') },
    })
    if (!content) throw new Error('The Markdown editor did not mount')
    const view = EditorView.findFromDOM(content)
    if (!view) throw new Error('The Markdown editor did not mount')
    const input = [
      ...content.querySelectorAll<HTMLTextAreaElement>(
        '.cm-markdown-block-widget .grid figcaption textarea',
      ),
    ][1]
    if (!input) throw new Error('The grid caption input did not mount')
    style.textContent =
      '.cm-markdown-block-widget .grid { display: grid; grid-template-columns: minmax(0, 1fr); align-items: start; gap: 16px } .cm-markdown-block-widget .grid figure > div { height: 260px } .cm-markdown-block-widget .grid figure { margin: 0 }'
    document.head.append(style)
    await vi.waitUntil(() =>
      [...content.querySelectorAll('img')].every(
        (image) => image.complete && image.naturalHeight > 0,
      ),
    )
    view.requestMeasure()
    for (let frame = 0; frame < 5; frame += 1) await nextFrame()
    input.scrollIntoView({ block: 'center' })
    await nextFrame()
    const before = {
      editorScroll: view.scrollDOM.scrollTop,
      scroll: Math.round(window.scrollY),
      visible:
        input.getBoundingClientRect().top >= 0 &&
        input.getBoundingClientRect().bottom <= window.innerHeight,
    }
    await userEvent.click(input)
    await nextFrame()
    const after = {
      editorScroll: view.scrollDOM.scrollTop,
      focused: document.activeElement === input,
      scroll: Math.round(window.scrollY),
      visible:
        input.getBoundingClientRect().top >= 0 &&
        input.getBoundingClientRect().bottom <= window.innerHeight,
    }

    const readOutput = () => ({
      editorScrollDelta: after.editorScroll - before.editorScroll,
      focused: after.focused,
      pageScrollDelta: after.scroll - before.scroll,
      visibleAfter: after.visible,
      visibleBefore: before.visible,
    })
    expect(readOutput()).toEqual({
      editorScrollDelta: 0,
      focused: true,
      pageScrollDelta: 0,
      visibleAfter: true,
      visibleBefore: true,
    })
  })

  it('keeps the page scroll position when Enter finishes editing a tall grid', async () => {
    const style = document.createElement('style')
    onTestFinished(async () => {
      style.remove()
      await page.viewport(1280, 800)
    })
    await page.viewport(390, 420)
    const image =
      'data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20width=%22240%22%20height=%22160%22/%3E'
    const grid = [
      '<ImageGrid>',
      `![first](${image})`,
      `![second](${image})`,
      `![third](${image})`,
      '</ImageGrid>',
    ].join('\n')
    const paragraphs = Array.from(
      { length: 30 },
      (_, index) => `paragraph ${String(index + 1)}`,
    ).join('\n\n')
    const source = `${paragraphs}\n\n${grid}\n\n${paragraphs}`
    const { content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: 1 },
    })
    if (!content) throw new Error('The Markdown editor did not mount')
    const view = EditorView.findFromDOM(content)
    if (!view) throw new Error('The Markdown editor did not mount')
    style.textContent =
      '.cm-markdown-block-widget .grid { display: grid; grid-template-columns: minmax(0, 1fr); align-items: start; gap: 16px } .cm-markdown-block-widget .grid figure > div { height: 260px } .cm-markdown-block-widget .grid figure { margin: 0 } .cm-markdown-block-widget .grid figcaption textarea { display: block; field-sizing: content }'
    document.head.append(style)
    view.dispatch({
      effects: EditorView.scrollIntoView(source.indexOf(grid), { y: 'start' }),
    })
    for (let frame = 0; frame < 12; frame += 1) await nextFrame()
    const input = [
      ...content.querySelectorAll<HTMLTextAreaElement>(
        '.cm-markdown-block-widget .grid figcaption textarea',
      ),
    ][1]
    const gridElement = content.querySelector<HTMLElement>(
      '.cm-markdown-block-widget .grid',
    )
    if (!input || !gridElement)
      throw new Error('The tall ImageGrid caption did not mount')
    input.scrollIntoView({ block: 'center' })
    for (let frame = 0; frame < 8; frame += 1) await nextFrame()
    const before = {
      gridAboveViewport: gridElement.getBoundingClientRect().top < 0,
      inputVisible:
        input.getBoundingClientRect().top >= 0 &&
        input.getBoundingClientRect().bottom <= window.innerHeight,
      scroll: Math.round(window.scrollY),
    }
    await userEvent.click(input)
    await userEvent.keyboard('q')
    for (let frame = 0; frame < 6; frame += 1) await nextFrame()
    await userEvent.keyboard('{Enter}')
    for (let frame = 0; frame < 10; frame += 1) await nextFrame()
    const afterFinish = Math.round(window.scrollY)

    const readOutput = () => ({
      active: view.state.field(markdownImageCaptionStateField)?.id ?? null,
      gridAboveViewport: before.gridAboveViewport,
      inputVisible: before.inputVisible,
      scrollDelta: afterFinish - before.scroll,
    })
    expect(readOutput()).toEqual({
      active: null,
      gridAboveViewport: true,
      inputVisible: true,
      scrollDelta: 0,
    })
  })

  it.each([
    [
      'ImageGrid image',
      [
        '<ImageGrid>',
        '![first](https://image.example.test/first.png)',
        '![editing](https://image.example.test/editing.png)',
        '![third](https://image.example.test/third.png)',
        '</ImageGrid>',
        '',
        'after',
      ].join('\n'),
    ],
    [
      'standalone image',
      [
        '![first](https://image.example.test/first.png)',
        '![editing](https://image.example.test/editing.png)',
        '![third](https://image.example.test/third.png)',
        '',
        'after',
      ].join('\n'),
    ],
  ] as const)(
    'stops editing when the active %s is removed remotely',
    async (_, source) => {
      const { body, content } = mountMarkdownEditor(source, [], undefined, {
        initialSelection: { anchor: source.indexOf('after') },
      })
      if (!content) throw new Error('The Markdown editor did not mount')
      const view = EditorView.findFromDOM(content)
      const input = content.querySelectorAll<HTMLTextAreaElement>(
        'figcaption textarea',
      )[1]
      if (!view || !input)
        throw new Error('The image caption input did not mount')
      await userEvent.fill(input, 'edited')
      const current = body.toJSON()
      const lineFrom = current.indexOf('![edited]')
      const lineTo = current.indexOf('\n', lineFrom)
      body.delete(lineFrom, lineTo - lineFrom + 1)
      await nextFrame()
      await nextFrame()
      const afterRemoval = {
        active: view.state.field(markdownImageCaptionStateField),
        activeElement: document.activeElement?.tagName ?? null,
        focused: document.activeElement === view.contentDOM,
        inputConnected: input.isConnected,
        selectionLine: view.state.doc.lineAt(view.state.selection.main.head)
          .text,
      }
      await userEvent.keyboard('Z')

      const readOutput = () => ({
        active: view.state.field(markdownImageCaptionStateField)?.id ?? null,
        afterRemoval,
        body: body.toJSON(),
        captions: Array.from(
          content.querySelectorAll<HTMLTextAreaElement>('figcaption textarea'),
          (caption) => caption.value,
        ),
        focused: document.activeElement === view.contentDOM,
      })
      const expectedBody = source
        .replace('![editing]', '![edited]')
        .replace('![edited](https://image.example.test/editing.png)\n', '')
      expect(readOutput()).toEqual({
        active: null,
        afterRemoval: {
          active: null,
          activeElement: 'BODY',
          focused: false,
          inputConnected: false,
          selectionLine: source.startsWith('<ImageGrid>')
            ? ''
            : '![third](https://image.example.test/third.png)',
        },
        body: expectedBody,
        captions: ['first', 'third'],
        focused: false,
      })
    },
  )

  it.each([
    { grid: true, kind: 'ImageGrid', key: 'Z', sameSource: false },
    { grid: true, kind: 'ImageGrid', key: 'Escape', sameSource: false },
    { grid: false, kind: 'standalone image', key: 'Z', sameSource: false },
    {
      grid: false,
      kind: 'standalone image',
      key: 'Escape',
      sameSource: false,
    },
    {
      grid: true,
      kind: 'ImageGrid with the same URL',
      key: 'Z',
      sameSource: true,
    },
    {
      grid: false,
      kind: 'standalone image with the same URL',
      key: 'Z',
      sameSource: true,
    },
  ] as const)(
    'keeps a remote $kind replacement intact after $key',
    async ({ grid, key, sameSource }) => {
      const images = [
        '![a](https://image.example.test/a.png)',
        '![b](https://image.example.test/b.png)',
        '![c](https://image.example.test/c.png)',
      ]
      const lines = grid
        ? ['<ImageGrid>', ...images, '</ImageGrid>', '', 'after']
        : [...images, '', 'after']
      const source = lines.join('\n')
      const { body, content } = mountMarkdownEditor(source, [], undefined, {
        initialSelection: { anchor: source.indexOf('after') },
      })
      if (!content) throw new Error('The Markdown editor did not mount')
      const view = EditorView.findFromDOM(content)
      const input = content.querySelectorAll<HTMLTextAreaElement>(
        'figcaption textarea',
      )[1]
      if (!view || !input)
        throw new Error('The image caption input did not mount')

      await userEvent.fill(input, 'edit')
      const current = body.toJSON()
      const lineFrom = current.indexOf('![edit]')
      const lineTo = current.indexOf('\n', lineFrom)
      const replacement = `![d](https://image.example.test/${sameSource ? 'b' : 'd'}.png)`
      body.applyDelta([
        { retain: lineFrom },
        { delete: lineTo - lineFrom },
        { insert: replacement },
      ])
      await nextFrame()
      await nextFrame()
      await userEvent.keyboard(key === 'Escape' ? '{Escape}' : 'Z')

      const readOutput = () => ({
        active: view.state.field(markdownImageCaptionStateField)?.id ?? null,
        body: body.toJSON(),
        captions: Array.from(
          content.querySelectorAll<HTMLTextAreaElement>('figcaption textarea'),
          (caption) => caption.value,
        ),
        focused: document.activeElement === view.contentDOM,
        oldInputConnected: input.isConnected,
      })
      expect(readOutput()).toEqual({
        active: null,
        body: `${current.slice(0, lineFrom)}${replacement}${current.slice(lineTo)}`,
        captions: ['a', 'd', 'c'],
        focused: false,
        oldInputConnected: false,
      })
    },
  )

  it.each([
    {
      change: 'above',
      label: 'the same grid inserted above',
      moveCaretByClick: false,
    },
    {
      change: 'image',
      label: 'an image inserted before the active image',
      moveCaretByClick: false,
    },
    {
      change: 'image',
      label: 'the caret moved by a click before an image is inserted',
      moveCaretByClick: true,
    },
  ] as const)(
    'preserves the active caption selection when $label',
    async ({ change, moveCaretByClick }) => {
      const first = '![first](https://image.example.test/first.png)'
      const second = '![second](https://image.example.test/second.png)'
      const grid = ['<ImageGrid>', first, second, '</ImageGrid>'].join('\n')
      const { body, content } = mountMarkdownEditor(
        `intro\n\n${grid}\n\nafter`,
        [],
        undefined,
        { initialSelection: { anchor: 1 } },
      )
      if (!content) throw new Error('The Markdown editor did not mount')
      const input = content.querySelectorAll<HTMLTextAreaElement>(
        '.cm-markdown-block-widget .grid figcaption textarea',
      )[1]
      if (!input) throw new Error('The grid caption input did not mount')
      await userEvent.fill(input, 'edit')
      await userEvent.keyboard('{ArrowLeft}{ArrowLeft}')
      if (moveCaretByClick) {
        await userEvent.click(input, {
          position: {
            x: 1,
            y: input.clientHeight / 2,
          },
        })
      }
      if (change === 'above') body.insert(0, `${grid}\n\n`)
      else body.insert(body.toJSON().indexOf(first), `${second}\n`)
      await nextFrame()
      await nextFrame()
      const continuedInput = content.querySelectorAll<HTMLTextAreaElement>(
        '.cm-markdown-block-widget .grid figcaption textarea',
      )[change === 'above' ? 3 : 2]
      if (!continuedInput)
        throw new Error('The remounted grid caption input did not mount')
      await userEvent.keyboard('XY')

      const readOutput = () => ({
        body: body.toJSON(),
        connected: input.isConnected,
        focused: document.activeElement === continuedInput,
        selection: {
          end: continuedInput.selectionEnd,
          start: continuedInput.selectionStart,
        },
        value: continuedInput.value,
      })
      const expectedBody =
        change === 'above'
          ? `${grid}\n\nintro\n\n<ImageGrid>\n${first}\n![edXYit](https://image.example.test/second.png)\n</ImageGrid>\n\nafter`
          : `intro\n\n<ImageGrid>\n${second}\n${first}\n![${moveCaretByClick ? 'XYedit' : 'edXYit'}](https://image.example.test/second.png)\n</ImageGrid>\n\nafter`
      expect(readOutput()).toEqual({
        body: expectedBody,
        connected: false,
        focused: true,
        selection: {
          end: moveCaretByClick ? 2 : 4,
          start: moveCaretByClick ? 2 : 4,
        },
        value: moveCaretByClick ? 'XYedit' : 'edXYit',
      })
    },
  )

  it('keeps an ImageGrid preview after clicking elsewhere in the editor', async () => {
    const source =
      '<ImageGrid>\n![first](https://image.example.test/first.png)\n</ImageGrid>\n\nafter'
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: source.indexOf('after') },
    })
    if (!content) throw new Error('The Markdown editor did not mount')
    const input = content.querySelector<HTMLTextAreaElement>(
      '.cm-markdown-block-widget .grid figcaption textarea',
    )
    const after = [...content.querySelectorAll<HTMLElement>('.cm-line')].find(
      (line) => line.textContent === 'after',
    )
    const view = EditorView.findFromDOM(content)
    if (!input || !after || !view)
      throw new Error('The ImageGrid preview did not mount')
    await userEvent.fill(input, 'edited')
    await userEvent.click(after, { position: { x: 3, y: 5 } })
    await nextFrame()

    const readOutput = () => ({
      active: view.state.field(markdownImageCaptionStateField)?.id ?? null,
      body: body.toJSON(),
      caption: content.querySelector<HTMLTextAreaElement>(
        '.cm-markdown-block-widget .grid figcaption textarea',
      )?.value,
      gridCount: content.querySelectorAll('.cm-markdown-block-widget .grid')
        .length,
      editorFocused: document.activeElement === view.contentDOM,
    })
    expect(readOutput()).toEqual({
      active: null,
      body: '<ImageGrid>\n![edited](https://image.example.test/first.png)\n</ImageGrid>\n\nafter',
      caption: 'edited',
      gridCount: 1,
      editorFocused: true,
    })
  })

  it('keeps an ImageGrid preview after focus leaves the editor', async () => {
    const source =
      '<ImageGrid>\n![first](https://image.example.test/first.png)\n</ImageGrid>\n\nafter'
    const outside = document.createElement('button')
    outside.textContent = 'outside'
    document.body.prepend(outside)
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: source.indexOf('after') },
    })
    if (!content) throw new Error('The Markdown editor did not mount')
    const input = content.querySelector<HTMLTextAreaElement>(
      '.cm-markdown-block-widget .grid figcaption textarea',
    )
    const view = EditorView.findFromDOM(content)
    if (!input || !view) throw new Error('The ImageGrid caption did not mount')
    await userEvent.fill(input, 'edited')
    await userEvent.click(outside)
    await nextFrame()
    outside.remove()

    const readOutput = () => ({
      active: view.state.field(markdownImageCaptionStateField)?.id ?? null,
      body: body.toJSON(),
      caption: content.querySelector<HTMLTextAreaElement>(
        '.cm-markdown-block-widget .grid figcaption textarea',
      )?.value,
      gridCount: content.querySelectorAll('.cm-markdown-block-widget .grid')
        .length,
      editorFocused: document.activeElement === view.contentDOM,
    })
    expect(readOutput()).toEqual({
      active: null,
      body: '<ImageGrid>\n![edited](https://image.example.test/first.png)\n</ImageGrid>\n\nafter',
      caption: 'edited',
      gridCount: 1,
      editorFocused: false,
    })
  })

  it.each([
    [
      'with a preceding line',
      'intro\n\n<ImageGrid>\n![first](https://image.example.test/first.png)\n</ImageGrid>',
      'intro\n\n<ImageGrid>\n![edited](https://image.example.test/first.png)\n</ImageGrid>',
      0,
      6,
      1,
    ],
    [
      'at document start',
      'intro\n\n<ImageGrid>\n![first](https://image.example.test/first.png)\n</ImageGrid>',
      '<ImageGrid>\n![edited](https://image.example.test/first.png)\n</ImageGrid>',
      7,
      '<ImageGrid>\n![edited](https://image.example.test/first.png)\n</ImageGrid>'
        .length,
      0,
    ],
  ] as const)(
    'places the cursor outside an ImageGrid after external blur at EOF %s',
    async (
      _,
      source,
      expectedBody,
      removePrefixLength,
      expectedSelection,
      expectedGridCount,
    ) => {
      const outside = document.createElement('button')
      document.body.prepend(outside)
      const { body, content } = mountMarkdownEditor(source, [], undefined, {
        initialSelection: {
          anchor: source.startsWith('intro') ? 1 : source.length,
        },
      })
      if (!content) throw new Error('The Markdown editor did not mount')
      const input = content.querySelector<HTMLTextAreaElement>(
        '.cm-markdown-block-widget .grid figcaption textarea',
      )
      const view = EditorView.findFromDOM(content)
      if (!input || !view)
        throw new Error('The ImageGrid caption did not mount')
      await userEvent.fill(input, 'edited')
      if (removePrefixLength > 0) body.delete(0, removePrefixLength)
      await userEvent.click(outside)
      await nextFrame()
      outside.remove()

      const readOutput = () => ({
        active: view.state.field(markdownImageCaptionStateField)?.id ?? null,
        body: body.toJSON(),
        focused: document.activeElement === view.contentDOM,
        gridCount: content.querySelectorAll('.cm-markdown-block-widget .grid')
          .length,
        selection: view.state.selection.main.head,
      })
      expect(readOutput()).toEqual({
        active: null,
        body: expectedBody,
        focused: false,
        gridCount: expectedGridCount,
        selection: expectedSelection,
      })
    },
  )

  it('moves the cursor past the real closing tag when a caption contains an escaped closing tag', async () => {
    const escapedClosingTag = String.raw`\</ImageGrid\>`
    const source = [
      '<ImageGrid>',
      '![first](https://image.example.test/first.png)',
      `![${escapedClosingTag}](https://image.example.test/second.png)`,
      '</ImageGrid>',
      'after',
    ].join('\n')
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: source.indexOf('after') },
    })
    if (!content) throw new Error('The Markdown editor did not mount')
    const input = content.querySelector<HTMLTextAreaElement>(
      '.cm-markdown-block-widget .grid figcaption textarea',
    )
    const view = EditorView.findFromDOM(content)
    if (!input || !view) throw new Error('The ImageGrid caption did not mount')
    await userEvent.fill(input, 'edited')
    await userEvent.keyboard('{Enter}')

    const readOutput = () => ({
      active: view.state.field(markdownImageCaptionStateField)?.id ?? null,
      body: body.toJSON(),
      focused: document.activeElement === view.contentDOM,
      gridCount: content.querySelectorAll('.cm-markdown-block-widget .grid')
        .length,
      selection: view.state.selection.main.head,
    })
    const expectedBody = source.replace('![first]', '![edited]')
    expect(readOutput()).toEqual({
      active: null,
      body: expectedBody,
      focused: true,
      gridCount: 1,
      selection: expectedBody.indexOf('after'),
    })
  })

  it('edits only the selected repeated image in the second grid', async () => {
    const image = '![same](https://image.example.test/same.png)'
    const grid = ['<ImageGrid>', image, '</ImageGrid>'].join('\n')
    const source = `${grid}\n\n${grid}\n\nafter`
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: source.indexOf('after') },
    })
    if (!content) throw new Error('The Markdown editor did not mount')
    const inputs = content.querySelectorAll<HTMLTextAreaElement>(
      '.cm-markdown-block-widget .grid figcaption textarea',
    )
    const target = inputs[1]
    if (!target) throw new Error('The second grid caption did not mount')
    await userEvent.fill(target, 'second grid')

    const readOutput = () => ({
      body: body.toJSON(),
      captions: Array.from(inputs, (input) => input.value),
    })
    expect(readOutput()).toEqual({
      body: `${grid}\n\n<ImageGrid>\n![second grid](https://image.example.test/same.png)\n</ImageGrid>\n\nafter`,
      captions: ['same', 'second grid'],
    })
  })

  it('edits Markdown captions in a grid that also contains an HTML image', async () => {
    const source = [
      '<ImageGrid>',
      '![Markdown](https://image.example.test/markdown.png)',
      '<img src="https://image.example.test/html.png" />',
      '</ImageGrid>',
      '',
      'after',
    ].join('\n')
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: source.indexOf('after') },
    })
    if (!content) throw new Error('The Markdown editor did not mount')
    const input = content.querySelector<HTMLTextAreaElement>(
      '.cm-markdown-block-widget .grid figcaption textarea',
    )
    if (!input) throw new Error('The Markdown image caption did not mount')
    await userEvent.fill(input, 'edited')

    const readOutput = () => ({
      body: body.toJSON(),
      captionCount: content.querySelectorAll(
        '.cm-markdown-block-widget .grid figcaption textarea',
      ).length,
      caption: input.value,
    })
    expect(readOutput()).toEqual({
      body: '<ImageGrid>\n![edited](https://image.example.test/markdown.png)\n<img src="https://image.example.test/html.png" />\n</ImageGrid>\n\nafter',
      captionCount: 1,
      caption: 'edited',
    })
  })

  it('keeps an editable caption under a failed image in a grid', async () => {
    const source = [
      '<ImageGrid>',
      '![caption](https://image.example.test/missing.png)',
      '</ImageGrid>',
      '',
      'after',
    ].join('\n')
    const { body, content } = mountMarkdownEditor(source, [], undefined, {
      initialSelection: { anchor: source.indexOf('after') },
    })
    if (!content) throw new Error('The Markdown editor did not mount')
    const image = content.querySelector<HTMLImageElement>(
      '.cm-markdown-block-widget .grid img',
    )
    if (!image) throw new Error('The grid image did not mount')
    image.dispatchEvent(new Event('error'))
    const input = content.querySelector<HTMLTextAreaElement>(
      '.cm-markdown-block-widget .grid figcaption textarea',
    )
    if (!input) throw new Error('The failed grid image caption did not mount')
    await userEvent.fill(input, 'edited')

    const readOutput = () => ({
      body: body.toJSON(),
      caption: input.value,
      fallback: content.querySelector('.cm-markdown-block-widget .grid code')
        ?.textContent,
    })
    expect(readOutput()).toEqual({
      body: '<ImageGrid>\n![edited](https://image.example.test/missing.png)\n</ImageGrid>\n\nafter',
      caption: 'edited',
      fallback: '![edited](https://image.example.test/missing.png)',
    })
  })
})
