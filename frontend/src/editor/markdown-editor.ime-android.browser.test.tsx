import { EditorView } from '@codemirror/view'
import { expect, it } from 'vitest'
import { cdp } from 'vitest/browser'

import { mountMarkdownEditor } from '#editor/__tests__/markdown-editor-setup.test'
import { nextFrame } from '#test-support/browser.test-support.test'

const initial = 'abc\n\nz'
const insertionPoint = initial.indexOf('\n\n')
const image =
  "![Sample](data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='1'%20height='1'%3E%3C/svg%3E)"

const compositionCases = [
  {
    name: 'one composition',
    markedText: ['てんき'],
    committedText: ['天気'],
    expectedText: 'abc天気',
  },
  {
    name: 'two consecutive compositions',
    markedText: ['てんき', 'を'],
    committedText: ['天気', 'を'],
    expectedText: 'abc天気を',
  },
]

async function compose(markedText: string, committedText: string) {
  await cdp().send('Input.imeSetComposition', {
    text: markedText,
    selectionStart: markedText.length,
    selectionEnd: markedText.length,
  })
  await cdp().send('Input.insertText', { text: committedText })
}

async function settle() {
  await nextFrame()
  await nextFrame()
}

it.each(compositionCases)(
  'resumes block preview updates after $name',
  async ({ committedText, expectedText, markedText }) => {
    const { body, content } = mountMarkdownEditor(initial, [], undefined, {
      initialSelection: { anchor: insertionPoint },
      showMoveHandles: true,
    })
    if (content === null) throw new Error('Markdown editor content is missing')
    const view = EditorView.findFromDOM(content)
    if (view === null) throw new Error('Markdown editor view is missing')
    view.focus()

    for (const [index, marked] of markedText.entries()) {
      const committed = committedText[index]
      if (committed === undefined) {
        throw new Error('IME composition has no committed text')
      }
      await compose(marked, committed)
    }
    await settle()

    view.dispatch({
      changes: { from: view.state.doc.length, insert: `\n\n${image}` },
      selection: { anchor: 0 },
    })
    await settle()

    const readOutput = () => ({
      body: body.toJSON(),
      previewCount: content.querySelectorAll('figure').length,
      visibleText: content
        .querySelector<HTMLElement>('.cm-line')
        ?.innerText.replace('⠿', '')
        .trim(),
    })
    expect(readOutput()).toEqual({
      body: `${expectedText}\n\nz\n\n${image}`,
      previewCount: 1,
      visibleText: expectedText,
    })
  },
)
