import { indentUnit } from '@codemirror/language'
import {
  EditorState,
  type Extension,
  Prec,
  Transaction,
} from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import { yCollab } from 'y-codemirror.next'
import * as Y from 'yjs'

import { getBody, setBody } from '#article/body'
import { MarkdownEditor, suggestionActionsPresentation } from '#editor/index'
import {
  createSuggestionLayer,
  type TextSuggestion,
} from '#editor/suggestion-layer'
import { altLabel } from '#lib/key-labels'
import { createMoveHistory, createOutlineEditorExtension } from '#outline/index'

const initialText = 'opening sentence\nselected sentence\nclosing sentence'
const cleanups: (() => void)[] = []

type SuggestionLayerConfiguration = NonNullable<
  Parameters<typeof createSuggestionLayer>[0]
>

interface CreateEditorOptions {
  layerOptions?: SuggestionLayerConfiguration
  selection?: number
  enableBlockMovement?: boolean
}

function createEditor(
  content = initialText,
  onResolve?: (decision: string) => void,
  additionalExtensions: Extension[] = [],
  options: CreateEditorOptions = {},
) {
  const doc = new Y.Doc()
  setBody(doc, content)
  const body = getBody(doc)
  const history = createMoveHistory(doc)
  const host = document.createElement('div')
  document.body.append(host)
  const layer = createSuggestionLayer({
    ...options.layerOptions,
    onResolve: (suggestion, decision) => {
      onResolve?.(decision)
      options.layerOptions?.onResolve?.(suggestion, decision)
    },
  })
  let view: EditorView | undefined

  act(() => {
    view = new EditorView({
      parent: host,
      state: EditorState.create({
        doc: body.toJSON(),
        ...(options.selection === undefined
          ? {}
          : { selection: { anchor: options.selection } }),
        extensions: [
          indentUnit.of('  '),
          history.extension,
          yCollab(body, null, { undoManager: false }),
          layer.extension,
          ...additionalExtensions,
          ...(options.enableBlockMovement === true
            ? [createOutlineEditorExtension(history)]
            : []),
        ],
      }),
    })
  })

  if (!view) throw new Error('The suggestion editor did not mount')
  cleanups.push(() => {
    act(() => view?.destroy())
    history.destroy()
    doc.destroy()
    host.remove()
  })

  const setSuggestion = (suggestion: TextSuggestion) => {
    let result: ReturnType<typeof layer.setSuggestions> | undefined
    act(() => {
      result = layer.setSuggestions([suggestion])
    })
    if (!result) throw new Error('Could not set suggestion')
    if (result.isErr())
      throw new Error(`Could not set suggestion: ${result.error.type}`)
  }

  return { body, doc, history, host, layer, setSuggestion, view }
}

function readEditorOutput<Value>(body: { toJSON(): Value }, view: EditorView) {
  return { body: body.toJSON(), editorFocused: view.hasFocus }
}

function dispatchKey(view: EditorView, key: string): void {
  view.contentDOM.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, key }),
  )
}

function dispatchUndo(view: EditorView): void {
  view.contentDOM.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'z',
      bubbles: true,
      [navigator.platform.includes('Mac') ? 'metaKey' : 'ctrlKey']: true,
    }),
  )
}

function createInsertionEditor() {
  const content = 'before after'
  const editor = createEditor(content)
  const from = 'before '.length
  editor.setSuggestion({
    id: 'suggestion-insert',
    from,
    to: from,
    replacement: 'new ',
  })
  return { ...editor, content, from }
}

// An unfocused suggestion shows one margin marker per line; only the focused
// suggestion renders its diff.
function hasSuggestion(host: HTMLElement): boolean {
  return host.querySelector('.cm-suggestion-marker, .suggestion-diff') !== null
}

function readTargets(host: HTMLElement): string[] {
  return Array.from(
    host.querySelectorAll('.cm-suggestion-target'),
    (target) => target.textContent,
  )
}

function readActions(host: HTMLElement): string[] {
  return Array.from(
    host.querySelectorAll('[aria-label="提案の操作"] button'),
    (button) => button.textContent,
  )
}

function findButton(host: HTMLElement, name: string): HTMLButtonElement {
  const button = Array.from(host.querySelectorAll('button')).find((candidate) =>
    candidate.textContent.startsWith(name),
  )
  if (!button) throw new Error(`Could not find the ${name} button`)
  return button
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('suggestion layer', () => {
  it('ignores overlapping initial suggestions', () => {
    const { host } = createEditor('short', undefined, [], {
      layerOptions: {
        initialSuggestions: [
          { id: 'suggestion-a', from: 0, to: 3, replacement: 'one' },
          { id: 'suggestion-b', from: 2, to: 4, replacement: 'two' },
        ],
      },
    })

    const readOutput = () => ({
      content: host.querySelector('.cm-content')?.textContent,
      suggestionVisible: hasSuggestion(host),
    })
    expect(readOutput()).toEqual({ content: 'short', suggestionVisible: false })
  })

  it('uses the editor selection to focus an initial suggestion', () => {
    const from = initialText.indexOf('selected')
    const { host } = createEditor(initialText, undefined, [], {
      layerOptions: {
        initialSuggestions: [
          {
            id: 'suggestion-initial',
            from,
            to: from + 'selected sentence'.length,
            replacement: 'revised sentence',
          },
        ],
      },
      selection: from,
    })

    const readOutput = () => ({
      diff: host.querySelector('.suggestion-diff-text')?.textContent ?? null,
      actions: readActions(host),
      buttonCount: host.querySelectorAll('button').length,
    })
    expect(readOutput()).toEqual({
      diff: 'selectedrevised sentence',
      actions: ['却下 Esc', '採用 Tab'],
      buttonCount: 2,
    })
  })

  it('maps a suggestion after an outside edit and removes it after an edit inside the range', () => {
    const { host, setSuggestion, view } = createEditor()
    const from = initialText.indexOf('selected')
    setSuggestion({
      id: 'suggestion-a',
      from,
      to: from + 'selected sentence'.length,
      replacement: 'revised sentence',
    })

    act(() => {
      view.dispatch({ changes: { from: 0, insert: 'new ' } })
    })
    const tracked = readTargets(host)
    act(() => {
      view.dispatch({
        changes: { from: from + 4 + 2, insert: 'x' },
      })
    })

    const readOutput = () => ({
      afterOutsideEdit: tracked,
      afterInsideEdit: hasSuggestion(host),
    })
    expect(readOutput()).toEqual({
      afterOutsideEdit: ['selected sentence'],
      afterInsideEdit: false,
    })
  })

  it('keeps an inline suggestion on the same paragraph line', () => {
    const content = 'A sentence with selected words in the middle.'
    const from = content.indexOf('selected')
    const { host, setSuggestion } = createEditor(content, undefined, [], {
      selection: from,
    })
    setSuggestion({
      id: 'suggestion-a',
      from,
      to: from + 'selected words'.length,
      replacement: 'revised words',
    })

    const readOutput = () => ({
      lineCount: host.querySelectorAll('.cm-line').length,
      text: host.querySelector('.cm-line')?.textContent,
    })
    expect(readOutput()).toEqual({
      lineCount: 1,
      text: 'A sentence with selectedrevised words in the middle.',
    })
  })

  it('updates a suggestion note when only the note changes', () => {
    const from = initialText.indexOf('selected sentence')
    const { host, setSuggestion } = createEditor(initialText, undefined, [], {
      selection: from,
    })
    const suggestion = {
      id: 'suggestion-with-note',
      from,
      to: from + 'selected sentence'.length,
      replacement: 'revised sentence',
    }
    setSuggestion({ ...suggestion, note: 'Earlier note' })
    setSuggestion({ ...suggestion, note: 'Updated note' })

    const readOutput = () => ({
      diff: host.querySelector('.suggestion-diff-text')?.textContent ?? null,
      note: host.querySelector('.suggestion-diff-note')?.textContent ?? null,
    })
    expect(readOutput()).toEqual({
      diff: 'selectedrevised sentence',
      note: 'Updated note',
    })
  })

  it('returns the current suggestions from the editor state', () => {
    const from = initialText.indexOf('selected')
    const { layer, setSuggestion } = createEditor()
    setSuggestion({
      id: 'suggestion-a',
      from,
      to: from + 'selected sentence'.length,
      replacement: 'revised sentence',
    })

    const readOutput = () => layer.getSuggestions()
    expect(readOutput()).toEqual([
      {
        id: 'suggestion-a',
        from,
        to: from + 'selected sentence'.length,
        replacement: 'revised sentence',
      },
    ])
  })

  it('focuses an unfocused suggestion when its margin marker is clicked', async () => {
    // The marker sits in the content's start padding, which the app's editor theme provides.
    const { host, setSuggestion } = createEditor(initialText, undefined, [
      EditorView.theme({ '.cm-content': { paddingInlineStart: '3rem' } }),
    ])
    const from = initialText.indexOf('selected')
    setSuggestion({
      id: 'suggestion-a',
      from,
      to: from + 'selected sentence'.length,
      replacement: 'revised sentence',
    })
    const unfocused = {
      targets: readTargets(host),
      actions: readActions(host),
    }

    await userEvent.click(findButton(host, '提案'))

    const readOutput = () => ({
      unfocused,
      editorFocused:
        host.querySelector('.cm-content') === document.activeElement,
      targets: readTargets(host),
      actions: readActions(host),
      markerCount: host.querySelectorAll('.cm-suggestion-marker').length,
    })
    expect(readOutput()).toEqual({
      unfocused: { targets: ['selected sentence'], actions: [] },
      editorFocused: true,
      targets: [],
      actions: ['却下 Esc', '採用 Tab'],
      markerCount: 0,
    })
  })

  it('displays a zero-length suggestion at its insertion point', () => {
    const { body, content, from, host, view } = createInsertionEditor()
    act(() => {
      view.dispatch({ selection: { anchor: from } })
    })

    const readOutput = () => ({
      body: body.toJSON(),
      actions: readActions(host),
      text: host.querySelector('.suggestion-diff-text')?.textContent,
    })
    expect(readOutput()).toEqual({
      body: content,
      actions: ['却下 Esc', '採用 Tab'],
      text: 'new ',
    })
  })

  it('accepts a zero-length suggestion as an insertion', () => {
    const { body, layer } = createInsertionEditor()

    act(() => {
      layer.accept('suggestion-insert')
    })

    expect(body.toJSON()).toEqual('before new after')
  })

  it('notifies the resolver when a suggestion is accepted', () => {
    let resolution: { decision: string; suggestionId: string } | undefined
    const { body, layer, setSuggestion } = createEditor(
      initialText,
      undefined,
      [],
      {
        layerOptions: {
          onResolve: (suggestion, decision) => {
            resolution = { decision, suggestionId: suggestion.id }
          },
        },
      },
    )
    const from = initialText.indexOf('selected sentence')
    setSuggestion({
      id: 'accepted-suggestion',
      from,
      to: from + 'selected sentence'.length,
      replacement: 'accepted sentence',
    })

    act(() => {
      layer.accept('accepted-suggestion')
    })

    const readOutput = () => ({ body: body.toJSON(), resolution })
    expect(readOutput()).toEqual({
      body: 'opening sentence\naccepted sentence\nclosing sentence',
      resolution: { decision: 'accept', suggestionId: 'accepted-suggestion' },
    })
  })

  it('notifies the resolver when a suggestion is rejected', () => {
    let resolution: { decision: string; suggestionId: string } | undefined
    const { body, layer, setSuggestion } = createEditor(
      initialText,
      undefined,
      [],
      {
        layerOptions: {
          onResolve: (suggestion, decision) => {
            resolution = { decision, suggestionId: suggestion.id }
          },
        },
      },
    )
    const from = initialText.indexOf('selected sentence')
    setSuggestion({
      id: 'rejected-suggestion',
      from,
      to: from + 'selected sentence'.length,
      replacement: 'accepted sentence',
    })

    act(() => {
      layer.reject('rejected-suggestion')
    })

    const readOutput = () => ({ body: body.toJSON(), resolution })
    expect(readOutput()).toEqual({
      body: initialText,
      resolution: {
        decision: 'reject',
        suggestionId: 'rejected-suggestion',
      },
    })
  })

  it('rejects a zero-length suggestion without changing the document', () => {
    const { body, content, host, layer } = createInsertionEditor()

    act(() => {
      layer.reject('suggestion-insert')
    })

    const readOutput = () => ({
      body: body.toJSON(),
      visible: hasSuggestion(host),
    })
    expect(readOutput()).toEqual({ body: content, visible: false })
  })

  it.each(['start', 'end'] as const)(
    'keeps a suggestion when text is inserted at its %s boundary',
    (boundary) => {
      const { body, host, layer, view } = createEditor()
      const from = initialText.indexOf('selected')
      const to = from + 'selected sentence'.length
      const insertion = boundary === 'start' ? 'prefix ' : ' suffix'
      const insertionPosition = boundary === 'start' ? from : to
      const result = layer.setSuggestions([
        {
          id: 'suggestion-a',
          from,
          to,
          replacement: 'revised sentence',
        },
      ])
      if (result.isErr()) throw new Error('Could not set suggestion')

      act(() => {
        view.dispatch({
          changes: { from: insertionPosition, insert: insertion },
        })
      })
      const targets = readTargets(host)
      act(() => {
        layer.accept('suggestion-a')
      })

      const expected =
        boundary === 'start'
          ? initialText.replace('selected sentence', 'prefix revised sentence')
          : initialText.replace('selected sentence', 'revised sentence suffix')
      const readOutput = () => ({ targets, body: body.toJSON() })
      expect(readOutput()).toEqual({
        targets: ['selected sentence'],
        body: expected,
      })
    },
  )

  it.each([
    {
      name: 'drops a proposal when a deletion crosses its start',
      from: 2,
      to: 6,
      insert: '',
      expectedVisible: false,
      expectedBody: 'abghijklmnop',
    },
    {
      name: 'drops a proposal when a deletion crosses its end',
      from: 8,
      to: 12,
      insert: '',
      expectedVisible: false,
      expectedBody: 'abcdefghmnop',
    },
    {
      name: 'keeps a proposal when a replacement ends at its start',
      from: 2,
      to: 4,
      insert: 'QR',
      expectedVisible: true,
      expectedBody: 'abQRXYZklmnop',
    },
    {
      name: 'keeps a proposal when a replacement starts at its end',
      from: 10,
      to: 12,
      insert: 'QR',
      expectedVisible: true,
      expectedBody: 'abcdXYZQRmnop',
    },
  ])('$name', ({ from, to, insert, expectedVisible, expectedBody }) => {
    const content = 'abcdefghijklmnop'
    const { body, host, layer, view } = createEditor(content)
    const result = layer.setSuggestions([
      {
        id: 'suggestion-boundary',
        from: 4,
        to: 10,
        replacement: 'XYZ',
      },
    ])
    if (result.isErr()) throw new Error('Could not set suggestion')

    act(() => {
      view.dispatch({ changes: { from, to, insert } })
    })
    const visibleAfterEdit = hasSuggestion(host)
    if (visibleAfterEdit) {
      act(() => {
        layer.accept('suggestion-boundary')
      })
    }

    const readOutput = () => ({
      visibleAfterEdit,
      body: body.toJSON(),
    })
    expect(readOutput()).toEqual({
      visibleAfterEdit: expectedVisible,
      body: expectedBody,
    })
  })

  it('drops a zero-length suggestion when text is inserted at its position', () => {
    const { host, from, view } = createInsertionEditor()

    act(() => {
      view.dispatch({ changes: { from, insert: 'edited ' } })
    })

    expect(hasSuggestion(host)).toEqual(false)
  })

  it('reuses a proposal widget when text before its range changes', () => {
    const from = initialText.indexOf('selected sentence')
    const to = from + 'selected sentence'.length
    const { body, host, setSuggestion, view } = createEditor(
      initialText,
      undefined,
      [],
      { selection: from },
    )
    setSuggestion({
      id: 'stable-proposal',
      from,
      to,
      replacement: 'A more concise sentence.',
    })
    const widgetBeforeEdit = host.querySelector<HTMLElement>(
      '.cm-suggestion-widget[data-suggestion-from]',
    )
    if (!widgetBeforeEdit)
      throw new Error('The proposal widget was not rendered')

    const insertedText = 'Earlier paragraph.\n\n'
    act(() => {
      view.dispatch({ changes: { from: 0, to: 0, insert: insertedText } })
    })

    const widgetAfterEdit = host.querySelector<HTMLElement>(
      '.cm-suggestion-widget[data-suggestion-from]',
    )
    if (!widgetAfterEdit) throw new Error('The proposal widget was removed')
    const readOutput = () => ({
      body: body.toJSON(),
      sameWidget: widgetAfterEdit === widgetBeforeEdit,
      position: {
        from: Number(widgetAfterEdit.dataset['suggestionFrom']),
        to: Number(widgetAfterEdit.dataset['suggestionTo']),
      },
    })
    expect(readOutput()).toEqual({
      body: `${insertedText}${initialText}`,
      sameWidget: true,
      position: {
        from: from + insertedText.length,
        to: to + insertedText.length,
      },
    })
  })

  it('drops a suggestion when a remote Yjs edit changes its range', () => {
    const { doc, host, setSuggestion } = createEditor()
    const peer = new Y.Doc()
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc))
    const from = initialText.indexOf('selected')
    setSuggestion({
      id: 'suggestion-a',
      from,
      to: from + 'selected sentence'.length,
      replacement: 'revised sentence',
    })

    const peerBody = getBody(peer)
    peerBody.insert(from + 3, 'x')
    act(() => {
      Y.applyUpdate(
        doc,
        Y.encodeStateAsUpdate(peer, Y.encodeStateVector(doc)),
        'remote',
      )
    })

    expect(hasSuggestion(host)).toEqual(false)
    peer.destroy()
  })

  it.each([
    {
      name: 'keeps an insertion proposal at an accepted suggestion end',
      suggestions: [
        {
          id: 'suggestion-main',
          from: 5,
          to: 13,
          replacement: 'XYZ',
        },
        {
          id: 'suggestion-end',
          from: 13,
          to: 13,
          replacement: '!',
        },
      ],
      action: 'accept' as const,
      actionId: 'suggestion-main',
      acceptedSuggestionId: 'suggestion-end',
      expectedBody: 'abcdeXYZ!nop',
    },
    {
      name: 'keeps an insertion proposal when a replacement starts at its position',
      suggestions: [
        {
          id: 'suggestion-start',
          from: 5,
          to: 5,
          replacement: '!',
        },
      ],
      action: 'replace' as const,
      from: 5,
      to: 9,
      insert: 'WXYZ',
      acceptedSuggestionId: 'suggestion-start',
      expectedBody: 'abcde!WXYZjklmnop',
    },
  ])('$name', (testCase) => {
    const { body, layer, view } = createEditor('abcdefghijklmnop')
    const result = layer.setSuggestions(testCase.suggestions)
    if (result.isErr()) throw new Error('Could not set suggestions')

    if (testCase.action === 'accept') {
      act(() => {
        layer.accept(testCase.actionId)
      })
    } else {
      act(() => {
        view.dispatch({
          changes: {
            from: testCase.from,
            to: testCase.to,
            insert: testCase.insert,
          },
        })
      })
    }
    act(() => {
      layer.accept(testCase.acceptedSuggestionId)
    })

    expect(body.toJSON()).toEqual(testCase.expectedBody)
  })

  it('drops a suggestion when its block is moved by delete and insert', () => {
    const content = 'before\nmove this block\nafter'
    const { body, doc, host, setSuggestion } = createEditor(content)
    const from = content.indexOf('move')
    setSuggestion({
      id: 'suggestion-a',
      from,
      to: from + 'move this block'.length,
      replacement: 'move the block',
    })

    act(() => {
      doc.transact(() => {
        const moved = body
          .toJSON()
          .slice(from, from + 'move this block\n'.length)
        body.delete(from, moved.length)
        body.insert(body.length, moved)
      })
    })

    expect(hasSuggestion(host)).toEqual(false)
  })

  it('keeps a suggestion when a different block moves before its range', () => {
    const content = 'before\nselected sentence\nmoving block\nafter'
    const { body, doc, host, setSuggestion } = createEditor(content)
    const from = content.indexOf('selected')
    const movedFrom = content.indexOf('moving block')
    const movedText = 'moving block\n'
    setSuggestion({
      id: 'suggestion-a',
      from,
      to: from + 'selected sentence'.length,
      replacement: 'revised sentence',
    })

    act(() => {
      doc.transact(() => {
        body.delete(movedFrom, movedText.length)
        body.insert(0, movedText)
      })
    })
    const afterMove = hasSuggestion(host)
    act(() => {
      body.insert(movedText.length + from + 2, 'x')
    })

    const readOutput = () => ({
      afterMove,
      afterEdit: hasSuggestion(host),
    })
    expect(readOutput()).toEqual({ afterMove: true, afterEdit: false })
  })

  it('keeps adjacent typing separate from an accepted suggestion in history', () => {
    const content = 'before selected after'
    const from = content.indexOf('selected')
    const { body, history, layer, setSuggestion, view } = createEditor(content)
    setSuggestion({
      id: 'suggestion-a',
      from,
      to: from + 'selected'.length,
      replacement: 'revised sentence',
    })

    vi.spyOn(Date, 'now').mockReturnValue(10_100)
    act(() => {
      view.dispatch({
        changes: { from, insert: '!' },
        annotations: [
          Transaction.userEvent.of('input.type'),
          Transaction.time.of(10_000),
        ],
      })
      layer.accept('suggestion-a')
      view.dispatch({
        changes: { from: from + 1 + 'revised sentence'.length, insert: '?' },
        annotations: [
          Transaction.userEvent.of('input.type'),
          Transaction.time.of(10_200),
        ],
      })
    })

    const afterEdits = body.toJSON()
    const undoResults: boolean[] = []
    const afterUndo: string[] = []
    act(() => {
      for (let step = 0; step < 3; step += 1) {
        undoResults.push(
          history.undo(view).match(
            (didUndo) => didUndo,
            () => false,
          ),
        )
        afterUndo.push(body.toJSON())
      }
    })

    const readOutput = () => ({ afterEdits, undoResults, afterUndo })
    expect(readOutput()).toEqual({
      afterEdits: 'before !revised sentence? after',
      undoResults: [true, true, true],
      afterUndo: [
        'before !revised sentence after',
        'before !selected after',
        content,
      ],
    })
  })

  it('keeps prior typing when one undo reverses an accepted suggestion in MarkdownEditor', () => {
    const doc = new Y.Doc()
    setBody(doc, initialText)
    const body = getBody(doc)
    const host = document.createElement('div')
    document.body.append(host)
    const history = createMoveHistory(doc)
    const layer = createSuggestionLayer()
    const root = createRoot(host)
    act(() => {
      root.render(
        <MarkdownEditor
          extensions={[layer.extension]}
          history={history}
          text={body}
        />,
      )
    })
    cleanups.push(() => {
      act(() => {
        root.unmount()
      })
      history.destroy()
      doc.destroy()
      host.remove()
    })
    const content = host.querySelector<HTMLElement>('.cm-content')
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view) throw new Error('The Markdown editor did not mount')
    const from = initialText.indexOf('selected')

    let suggestionResult: ReturnType<typeof layer.setSuggestions> | undefined
    act(() => {
      suggestionResult = layer.setSuggestions([
        {
          id: 'suggestion-a',
          from,
          to: from + 'selected sentence'.length,
          replacement: 'revised sentence',
        },
      ])
    })
    if (!suggestionResult) throw new Error('Could not set suggestion')
    if (suggestionResult.isErr()) throw new Error('Could not set suggestion')

    act(() => {
      view.dispatch({
        changes: { from: 0, insert: 'new ' },
        annotations: Transaction.userEvent.of('input.type'),
      })
    })
    const afterTyping = body.toJSON()
    act(() => {
      layer.accept('suggestion-a')
    })
    const afterAccept = body.toJSON()
    act(() => {
      view.dispatch({
        changes: { from: body.toJSON().length, insert: '!' },
        annotations: Transaction.userEvent.of('input.type'),
      })
      dispatchUndo(view)
    })
    const afterFirstUndo = body.toJSON()
    act(() => {
      dispatchUndo(view)
    })

    const readOutput = () => ({
      afterAccept,
      afterTyping,
      afterFirstUndo,
      afterSecondUndo: body.toJSON(),
    })
    expect(readOutput()).toEqual({
      afterAccept: `new ${initialText.replace('selected sentence', 'revised sentence')}`,
      afterTyping: `new ${initialText}`,
      afterFirstUndo: `new ${initialText.replace('selected sentence', 'revised sentence')}`,
      afterSecondUndo: `new ${initialText}`,
    })
  })

  it('moves to the next suggestion before using Tab for the editor default', () => {
    const { host, layer, view } = createEditor()
    const first = initialText.indexOf('selected')
    const second = initialText.indexOf('closing')
    const result = layer.setSuggestions([
      {
        id: 'suggestion-b',
        from: second,
        to: initialText.length,
        replacement: 'last replacement',
      },
      {
        id: 'suggestion-a',
        from: first,
        to: first + 'opening sentence'.length,
        replacement: 'first replacement',
      },
    ])
    if (result.isErr()) throw new Error('Could not set suggestions')

    act(() => {
      view.dispatch({ selection: { anchor: 0 } })
      dispatchKey(view, 'Tab')
    })

    const readOutput = () => ({
      cursor: view.state.selection.main.head,
      focusedCount: host.querySelectorAll('.suggestion-diff').length,
    })
    expect(readOutput()).toEqual({ cursor: first, focusedCount: 1 })
  })

  describe('moving between suggestions', () => {
    const openingFrom = 0
    const selectedFrom = initialText.indexOf('selected')
    const closingFrom = initialText.indexOf('closing')

    function lineSuggestion(id: string, from: number, text: string) {
      return { id, from, to: from + text.length, replacement: 'revised' }
    }

    function setLayerSuggestions(
      layer: ReturnType<typeof createSuggestionLayer>,
      suggestions: ReturnType<typeof lineSuggestion>[],
    ): void {
      act(() => {
        layer.setSuggestions(suggestions).match(
          () => undefined,
          () => {
            throw new Error('Could not set suggestions')
          },
        )
      })
    }

    function createEditorWithTwoSuggestions(extensions: Extension[] = []) {
      const editor = createEditor(initialText, undefined, extensions)
      setLayerSuggestions(editor.layer, [
        lineSuggestion('first', selectedFrom, 'selected sentence'),
        lineSuggestion('second', closingFrom, 'closing sentence'),
      ])
      return editor
    }

    function moveCursor(view: EditorView, anchor: number): void {
      act(() => {
        view.dispatch({ selection: { anchor } })
      })
    }

    function readBar(host: HTMLElement): string | null {
      return (
        host.querySelector('[aria-label="提案の操作"]')?.textContent ?? null
      )
    }

    it.each([
      { layout: 'most keyboards', key: ']' },
      { layout: 'macOS, which reports the typed character', key: '‘' },
    ])('moves on Alt-] with $layout', ({ key }) => {
      const { host, view } = createEditorWithTwoSuggestions()
      moveCursor(view, openingFrom)

      const press = () => {
        act(() => {
          view.contentDOM.dispatchEvent(
            new KeyboardEvent('keydown', { altKey: true, bubbles: true, key }),
          )
        })
        return { cursor: view.state.selection.main.head, bar: readBar(host) }
      }
      const readOutput = () => ({
        toFirst: press(),
        toSecond: press(),
        wrapped: press(),
      })

      const hint = `${altLabel}] 次の提案却下 Esc採用 Tab`
      expect(readOutput()).toEqual({
        toFirst: {
          cursor: selectedFrom,
          bar: `段落を置き換え · 1 / 2${hint}`,
        },
        toSecond: {
          cursor: closingFrom,
          bar: `段落を置き換え · 2 / 2${hint}`,
        },
        wrapped: {
          cursor: selectedFrom,
          bar: `段落を置き換え · 1 / 2${hint}`,
        },
      })
    })

    it('leaves Option+] for typing when there is no suggestion', () => {
      const { view } = createEditor()
      const event = new KeyboardEvent('keydown', {
        altKey: true,
        bubbles: true,
        cancelable: true,
        key: '‘',
      })

      act(() => {
        view.contentDOM.dispatchEvent(event)
      })

      expect(event.defaultPrevented).toBe(false)
    })

    it('moves both ways from the buttons in the bottom sheet on a phone', async () => {
      const { host, view } = createEditorWithTwoSuggestions([
        suggestionActionsPresentation.of('sheet'),
      ])
      moveCursor(view, selectedFrom)

      const click = async (name: string) => {
        await clickSheetButton(host, name)
        return { cursor: view.state.selection.main.head, bar: readBar(host) }
      }
      const output = {
        next: await click('次の提案'),
        previous: await click('前の提案'),
        wrapped: await click('前の提案'),
        editorFocused: view.hasFocus,
      }

      const readOutput = () => output
      expect(readOutput()).toEqual({
        next: { cursor: closingFrom, bar: '段落を置き換え‹2/2›却下採用' },
        previous: { cursor: selectedFrom, bar: '段落を置き換え‹1/2›却下採用' },
        wrapped: { cursor: closingFrom, bar: '段落を置き換え‹2/2›却下採用' },
        editorFocused: true,
      })
    })

    function clickSheetButton(host: HTMLElement, name: string) {
      const button = host.querySelector(`button[aria-label="${name}"]`)
      if (!button) throw new Error(`Missing the ${name} button`)
      return userEvent.click(button)
    }

    it('reaches and leaves the later of two touching suggestions', async () => {
      const { host, layer, view } = createEditor(initialText, undefined, [
        suggestionActionsPresentation.of('sheet'),
      ])
      setLayerSuggestions(layer, [
        lineSuggestion('first', 0, 'opening'),
        lineSuggestion('second', 'opening'.length, ' sentence'),
      ])
      moveCursor(view, 0)

      await clickSheetButton(host, '次の提案')
      const afterNext = readBar(host)
      await clickSheetButton(host, '前の提案')

      const readOutput = () => ({ afterNext, afterPrevious: readBar(host) })
      expect(readOutput()).toEqual({
        afterNext: '選択範囲を置き換え‹2/2›却下採用',
        afterPrevious: '選択範囲を置き換え‹1/2›却下採用',
      })
    })
  })

  it('passes Tab to the next keymap when no suggestion or list item is active', () => {
    let fallbackRuns = 0
    const { body, view } = createEditor(initialText, undefined, [
      Prec.lowest(
        keymap.of([
          {
            key: 'Tab',
            run: () => {
              fallbackRuns += 1
              return true
            },
          },
        ]),
      ),
    ])

    act(() => {
      dispatchKey(view, 'Tab')
    })

    const readOutput = () => ({ body: body.toJSON(), fallbackRuns })
    expect(readOutput()).toEqual({ body: initialText, fallbackRuns: 1 })
  })

  it('accepts a focused suggestion from its button and restores editor focus', async () => {
    const { body, host, setSuggestion, view } = createEditor()
    const from = initialText.indexOf('selected')
    setSuggestion({
      id: 'suggestion-a',
      from,
      to: from + 'selected sentence'.length,
      replacement: 'revised sentence',
    })
    act(() => {
      view.dispatch({ selection: { anchor: from } })
    })
    await userEvent.click(findButton(host, '採用'))

    const readOutput = () => ({
      body: body.toJSON(),
      editorFocused: view.hasFocus,
    })
    expect(readOutput()).toEqual({
      body: initialText.replace('selected sentence', 'revised sentence'),
      editorFocused: true,
    })
  })

  it('accepts a focused suggestion from the bottom sheet on a phone', async () => {
    const { body, host, setSuggestion, view } = createEditor(
      initialText,
      undefined,
      [suggestionActionsPresentation.of('sheet')],
    )
    const from = initialText.indexOf('selected')
    setSuggestion({
      id: 'suggestion-a',
      from,
      to: from + 'selected sentence'.length,
      replacement: 'revised sentence',
    })
    act(() => {
      view.dispatch({ selection: { anchor: from } })
    })
    const actionsBeforeAccept = readActions(host)
    await userEvent.click(findButton(host, '採用'))

    const readOutput = () => ({
      actionsBeforeAccept,
      body: body.toJSON(),
      editorFocused: view.hasFocus,
    })
    expect(readOutput()).toEqual({
      actionsBeforeAccept: ['却下', '採用'],
      body: initialText.replace('selected sentence', 'revised sentence'),
      editorFocused: true,
    })
  })

  it('rejects a focused suggestion from its button and restores editor focus', async () => {
    const { body, host, setSuggestion, view } = createEditor()
    const from = initialText.indexOf('selected')
    setSuggestion({
      id: 'suggestion-a',
      from,
      to: from + 'selected sentence'.length,
      replacement: 'revised sentence',
    })
    act(() => {
      view.dispatch({ selection: { anchor: from } })
    })
    await userEvent.click(findButton(host, '却下'))

    const readOutput = () => ({
      body: body.toJSON(),
      visible: hasSuggestion(host),
      editorFocused: view.hasFocus,
    })
    expect(readOutput()).toEqual({
      body: initialText,
      visible: false,
      editorFocused: true,
    })
  })

  it('prioritizes list indentation before moving to the next suggestion', () => {
    const content = '- list item\n\nlast line'
    const { body, layer, view } = createEditor(content, undefined, [], {
      enableBlockMovement: true,
    })
    const suggestions = layer.setSuggestions([
      {
        id: 'suggestion-a',
        from: content.indexOf('last'),
        to: content.length,
        replacement: 'final line',
      },
    ])
    if (suggestions.isErr()) throw new Error('Could not set suggestions')
    act(() => {
      view.dispatch({ selection: { anchor: 4 } })
      dispatchKey(view, 'Tab')
    })

    expect(body.toJSON()).toEqual('  - list item\n\nlast line')
  })

  it.each([
    { name: 'unordered', content: '  - list item', expected: '- list item' },
    { name: 'ordered', content: '  1. list item', expected: '1. list item' },
    {
      name: 'deeply indented',
      content: '    - list item',
      expected: '  - list item',
    },
  ])(
    'dedents an $name list item and keeps editor focus on Shift-Tab',
    async ({ content, expected }) => {
      const { body, view } = createEditor(content)
      view.focus()

      await userEvent.keyboard('{Shift>}{Tab}{/Shift}')

      expect(readEditorOutput(body, view)).toEqual({
        body: expected,
        editorFocused: true,
      })
    },
  )

  it('dedents selected list lines when the cursor ends at the next blank line', async () => {
    const content = '  - first item\n  1. second item\n\nlast line'
    const blankLineStart = content.indexOf('\n\n') + 1
    const { body, view } = createEditor(content)
    act(() => {
      view.dispatch({ selection: { anchor: 0, head: blankLineStart } })
      view.focus()
    })

    await userEvent.keyboard('{Shift>}{Tab}{/Shift}')

    expect(readEditorOutput(body, view)).toEqual({
      body: '- first item\n1. second item\n\nlast line',
      editorFocused: true,
    })
  })

  it('keeps editor focus when a list item cannot be dedented further', async () => {
    const content = '- list item'
    const { body, view } = createEditor(content)
    view.focus()

    await userEvent.keyboard('{Shift>}{Tab}{/Shift}')

    expect(readEditorOutput(body, view)).toEqual({
      body: content,
      editorFocused: true,
    })
  })

  it('dedents a list item after a selected non-list line', async () => {
    const content = 'intro\n  - list item'
    const { body, view } = createEditor(content)
    act(() => {
      view.dispatch({ selection: { anchor: 0, head: content.length } })
      view.focus()
    })

    await userEvent.keyboard('{Shift>}{Tab}{/Shift}')

    expect(readEditorOutput(body, view)).toEqual({
      body: 'intro\n- list item',
      editorFocused: true,
    })
  })

  it('moves focus out of the editor when the selection contains no list item', async () => {
    const previousButton = document.createElement('button')
    document.body.append(previousButton)
    cleanups.push(() => {
      previousButton.remove()
    })
    const { view } = createEditor('plain text')
    view.focus()

    await userEvent.keyboard('{Shift>}{Tab}{/Shift}')

    expect(document.activeElement).toBe(previousButton)
  })

  it('moves focus out when a selection ends at a list line start', async () => {
    const previousButton = document.createElement('button')
    document.body.append(previousButton)
    cleanups.push(() => {
      previousButton.remove()
    })
    const content = 'plain text\n  - list item'
    const listLineStart = content.indexOf('  -')
    const { body, view } = createEditor(content)
    act(() => {
      view.dispatch({ selection: { anchor: 0, head: listLineStart } })
      view.focus()
    })

    await userEvent.keyboard('{Shift>}{Tab}{/Shift}')

    const readOutput = () => ({
      ...readEditorOutput(body, view),
      focusMovedToPreviousButton: document.activeElement === previousButton,
    })
    expect(readOutput()).toEqual({
      body: content,
      editorFocused: false,
      focusMovedToPreviousButton: true,
    })
  })

  it('dedents a list item without resolving its open suggestion on Shift-Tab', async () => {
    const content = '  - list item'
    let resolution: string | undefined
    const { body, host, setSuggestion, view } = createEditor(
      content,
      (decision) => {
        resolution = decision
      },
    )
    const from = content.indexOf('list item')
    setSuggestion({
      id: 'suggestion-list',
      from,
      to: content.length,
      replacement: 'revised item',
    })
    act(() => {
      view.dispatch({ selection: { anchor: from } })
      view.focus()
    })

    await userEvent.keyboard('{Shift>}{Tab}{/Shift}')

    const readOutput = () => ({
      ...readEditorOutput(body, view),
      suggestionVisible: hasSuggestion(host),
      resolution,
    })
    expect(readOutput()).toEqual({
      body: '- list item',
      suggestionVisible: true,
      resolution: undefined,
      editorFocused: true,
    })
  })

  it('accepts a focused suggestion in a list before indenting on Tab', () => {
    const content = '- selected sentence\nnext line'
    const { body, layer, view } = createEditor(content, undefined, [], {
      enableBlockMovement: true,
    })
    const from = content.indexOf('selected')
    const result = layer.setSuggestions([
      {
        id: 'suggestion-list',
        from,
        to: from + 'selected sentence'.length,
        replacement: 'revised sentence',
      },
    ])
    if (result.isErr()) throw new Error('Could not set suggestion')

    act(() => {
      view.dispatch({ selection: { anchor: from } })
      dispatchKey(view, 'Tab')
    })

    expect(body.toJSON()).toEqual('- revised sentence\nnext line')
  })

  it('rejects a focused suggestion when Escape is pressed', () => {
    const from = initialText.indexOf('selected sentence')
    let resolution: { decision: string; suggestionId: string } | undefined
    const { body, host, layer, setSuggestion, view } = createEditor(
      initialText,
      undefined,
      [],
      {
        layerOptions: {
          onResolve: (suggestion, decision) => {
            resolution = { decision, suggestionId: suggestion.id }
          },
        },
      },
    )
    setSuggestion({
      id: 'escape-rejected-suggestion',
      from,
      to: from + 'selected sentence'.length,
      replacement: 'revised sentence',
    })

    act(() => {
      view.dispatch({ selection: { anchor: from } })
      dispatchKey(view, 'Escape')
    })

    const readOutput = () => ({
      body: body.toJSON(),
      hasSuggestion: hasSuggestion(host),
      resolution,
      suggestions: layer.getSuggestions().map(({ id }) => id),
    })
    expect(readOutput()).toEqual({
      body: initialText,
      hasSuggestion: false,
      resolution: {
        decision: 'reject',
        suggestionId: 'escape-rejected-suggestion',
      },
      suggestions: [],
    })
  })

  it('passes Escape to the next keymap when there is no active state', () => {
    let fallbackRuns = 0
    const { body, view } = createEditor(initialText, undefined, [
      Prec.lowest(
        keymap.of([
          {
            key: 'Escape',
            run: () => {
              fallbackRuns += 1
              return true
            },
          },
        ]),
      ),
    ])

    act(() => {
      dispatchKey(view, 'Escape')
    })

    const readOutput = () => ({ body: body.toJSON(), fallbackRuns })
    expect(readOutput()).toEqual({ body: initialText, fallbackRuns: 1 })
  })
})
