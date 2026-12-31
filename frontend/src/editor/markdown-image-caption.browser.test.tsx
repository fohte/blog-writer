import { EditorView } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'

import { mountMarkdownEditor } from '#editor/__tests__/markdown-editor-setup.test'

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
    const input = inputs?.[1]
    if (!input) throw new Error('The second image caption input did not mount')

    await userEvent.fill(input, '日本語 [a] \\ <b> & `c`')
    const escapedCaption = '日本語 \\[a\\] \\\\ \\<b\\> \\& \\`c\\`'
    body.insert(0, 'Prefix\n')

    const readOutput = () => ({
      body: body.toJSON(),
      caption: input.value,
      count: content?.querySelectorAll('figure').length ?? 0,
      focused: document.activeElement === input,
    })
    expect(readOutput()).toEqual({
      body: `Prefix\n${markdown}\n\n![${escapedCaption}](https://image.example.test/photo.png)`,
      caption: '日本語 [a] \\ <b> & `c`',
      count: 2,
      focused: true,
    })
  })

  it('undoes and redoes caption edits without losing input focus', async () => {
    const source = '![before](https://image.example.test/photo.png)'
    const { body, content } = mountMarkdownEditor(source)
    const input = content?.querySelector<HTMLTextAreaElement>(
      'figcaption textarea',
    )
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
      afterUndo: { body: source, value: 'before' },
      afterRedo: '![after](https://image.example.test/photo.png)',
      focused: true,
      value: 'after',
    })
  })

  it('keeps the image source valid when finishing with Escape', async () => {
    const source = '![before](https://image.example.test/photo.png)\nAfter'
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
      inputValue: 'before',
      selection: source.indexOf('After'),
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

    const readOutput = () => ({
      body: body.toJSON(),
      defaultPrevented: enter.defaultPrevented,
      focused: document.activeElement === input,
      value: input.value,
    })
    expect(readOutput()).toEqual({
      body: '![にほんご](https://image.example.test/photo.png)',
      defaultPrevented: false,
      focused: true,
      value: 'にほんご',
    })
  })
})
