import type { Transaction } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { expect, it } from 'vitest'

import { mountMarkdownEditor } from '#editor/__tests__/markdown-editor-setup.test'
import { nextFrame } from '#test-support/browser.test-support.test'

const initial = '前の段落。\n\n明日は\n\n次の段落。\n'
const insertionPoint = initial.indexOf('\n\n次')
const image =
  "![Sample](data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='1'%20height='1'%3E%3C/svg%3E)"

type IosIme = {
  mark: (text: string) => Promise<void>
  confirm: (
    text: string,
    options?: { reportSelectionChange?: boolean },
  ) => Promise<void>
}

async function settle() {
  await nextFrame()
  await nextFrame()
  await new Promise<void>((resolve) => setTimeout(resolve, 80))
}

function createIme(view: EditorView): IosIme {
  const content = view.contentDOM
  const selection = content.ownerDocument.getSelection()
  if (selection === null) throw new Error('IME selection is missing')
  let compositionNode: Text | null = null
  let compositionStart = 0
  let markedText = ''

  const dispatchInput = (
    type: string,
    inputType: string,
    data: string | null,
  ) => {
    content.dispatchEvent(
      new InputEvent(type, {
        bubbles: true,
        cancelable: type === 'beforeinput',
        data,
        inputType,
      }),
    )
  }
  const dispatchComposition = (type: string, data: string) => {
    content.dispatchEvent(new CompositionEvent(type, { bubbles: true, data }))
  }

  return {
    async mark(text) {
      if (markedText.length === 0) {
        dispatchComposition('compositionstart', '')
        await Promise.resolve()
        const focusNode = selection.focusNode
        if (!(focusNode instanceof Text)) {
          throw new Error('IME selection is not inside a text node')
        }
        compositionNode = focusNode
        compositionStart = selection.focusOffset
      }

      dispatchComposition('compositionupdate', text)
      dispatchInput('beforeinput', 'insertCompositionText', text)
      await Promise.resolve()

      if (compositionNode === null) {
        throw new Error('IME composition has no text node')
      }
      if (markedText.length > 0) {
        selection.setBaseAndExtent(
          compositionNode,
          compositionStart,
          compositionNode,
          compositionStart + markedText.length,
        )
        compositionNode.deleteData(compositionStart, markedText.length)
      }
      compositionNode.insertData(compositionStart, text)
      selection.collapse(compositionNode, compositionStart + text.length)
      markedText = text

      dispatchInput('input', 'insertCompositionText', text)
      await Promise.resolve()
    },
    async confirm(text, options = {}) {
      dispatchInput('beforeinput', 'deleteCompositionText', null)
      await Promise.resolve()
      if (compositionNode === null) {
        throw new Error('IME composition has no text node')
      }
      selection.setBaseAndExtent(
        compositionNode,
        compositionStart,
        compositionNode,
        compositionStart + markedText.length,
      )
      if (options.reportSelectionChange === true) {
        content.ownerDocument.dispatchEvent(new Event('selectionchange'))
        await Promise.resolve()
      }
      compositionNode.deleteData(compositionStart, markedText.length)
      selection.collapse(compositionNode, compositionStart)
      dispatchInput('input', 'deleteCompositionText', null)
      await Promise.resolve()

      dispatchInput('beforeinput', 'insertFromComposition', text)
      await Promise.resolve()
      compositionNode.insertData(compositionStart, text)
      selection.collapse(compositionNode, compositionStart + text.length)
      dispatchInput('input', 'insertFromComposition', text)
      await Promise.resolve()
      dispatchComposition('compositionend', text)
      markedText = ''
      await Promise.resolve()
    },
  }
}

function createEditor() {
  const transactions: Transaction[] = []
  const updateListener = EditorView.updateListener.of((update) => {
    transactions.push(...update.transactions)
  })
  const { body, content } = mountMarkdownEditor(
    initial,
    [updateListener],
    undefined,
    {
      initialSelection: { anchor: insertionPoint },
      showMoveHandles: true,
    },
  )
  if (content === null) throw new Error('Markdown editor content is missing')
  const view = EditorView.findFromDOM(content)
  if (view === null) throw new Error('Markdown editor view is missing')
  view.focus()
  return { body, content, view, ime: createIme(view), transactions }
}

function readOutput(
  body: ReturnType<typeof mountMarkdownEditor>['body'],
  content: HTMLElement,
  view: EditorView,
) {
  const line = content.querySelectorAll<HTMLElement>('.cm-line')[2]
  if (line === undefined) throw new Error('IME line is missing')
  const selection = view.state.selection.main
  return {
    body: body.toJSON(),
    visible: line.textContent.replace('⠿', ''),
    previewCount: content.querySelectorAll('figure').length,
    selection: {
      anchor: selection.anchor - insertionPoint,
      head: selection.head - insertionPoint,
      text: content.ownerDocument.getSelection()?.toString() ?? '',
    },
  }
}

async function markCandidate(ime: IosIme) {
  await ime.mark('て')
  await nextFrame()
  await ime.mark('てん')
  await nextFrame()
  await ime.mark('てんき')
  await settle()
}

it('commits the selected iOS candidate and resumes block widget updates', async () => {
  const { body, content, view, ime } = createEditor()
  await markCandidate(ime)
  await ime.confirm('天気')
  await settle()
  view.dispatch({
    changes: { from: view.state.doc.length, insert: `\n${image}` },
  })
  await settle()

  expect(readOutput(body, content, view)).toEqual({
    body: `前の段落。\n\n明日は天気\n\n次の段落。\n\n${image}`,
    visible: '明日は天気',
    previewCount: 1,
    selection: { anchor: 2, head: 2, text: '' },
  })
})

it('keeps the committed text when the next iOS composition starts immediately', async () => {
  const { body, content, view, ime, transactions } = createEditor()
  await markCandidate(ime)
  await ime.confirm('天気')
  const transactionCountBeforeNextComposition = transactions.length
  await ime.mark('を')
  await nextFrame()
  const duringNextComposition = {
    ...readOutput(body, content, view),
    compositionStarted: view.compositionStarted,
  }
  const compositionResetDispatchCount = transactions
    .slice(transactionCountBeforeNextComposition)
    .filter((transaction) => !transaction.isUserEvent('input.type.compose'))
    .flatMap((transaction) => transaction.effects)
    .filter((effect) => effect.value === false).length
  await ime.confirm('を')
  view.dispatch({
    changes: { from: view.state.doc.length, insert: `\n${image}` },
  })
  await settle()

  const readScenario = () => ({
    duringNextComposition,
    compositionResetDispatchCount,
    committed: readOutput(body, content, view),
  })
  expect(readScenario()).toEqual({
    duringNextComposition: {
      body: '前の段落。\n\n明日は天気を\n\n次の段落。\n',
      visible: '明日は天気を',
      previewCount: 0,
      selection: { anchor: 3, head: 3, text: '' },
      compositionStarted: true,
    },
    compositionResetDispatchCount: 0,
    committed: {
      body: `前の段落。\n\n明日は天気を\n\n次の段落。\n\n${image}`,
      visible: '明日は天気を',
      previewCount: 1,
      selection: { anchor: 3, head: 3, text: '' },
    },
  })
})

it('does not leave a one-character iOS conversion selected', async () => {
  const { body, content, view, ime } = createEditor()
  await ime.mark('を')
  await settle()
  await ime.confirm('を', { reportSelectionChange: true })
  await settle()

  expect(readOutput(body, content, view)).toEqual({
    body: '前の段落。\n\n明日はを\n\n次の段落。\n',
    visible: '明日はを',
    previewCount: 0,
    selection: { anchor: 1, head: 1, text: '' },
  })
})
