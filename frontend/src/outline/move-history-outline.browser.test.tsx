import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import * as Y from 'yjs'

import { getBody } from '#article/index'
import { createBodyMenuEditor } from '#outline/body-menu-editor.test-support.test'
import { ArticleOutline } from '#outline/index'
import { pressRedo, pressUndo } from '#outline/move-history.test-support.test'

const cleanups: (() => void)[] = []

function mountOutline(markdown: string) {
  const editor = createBodyMenuEditor(markdown)
  const outlineHost = document.createElement('div')
  document.body.append(outlineHost)
  const root = createRoot(outlineHost)
  act(() => {
    root.render(
      <ArticleOutline
        doc={editor.doc}
        history={editor.history}
        view={editor.view}
      />,
    )
  })
  cleanups.push(() => {
    act(() => {
      root.unmount()
    })
    outlineHost.remove()
    editor.cleanup()
  })

  return { ...editor, outlineHost }
}

function applyRemoteInsertion(doc: Y.Doc, index: number, text: string) {
  const remote = new Y.Doc()
  Y.applyUpdate(remote, Y.encodeStateAsUpdate(doc))
  getBody(remote).insert(index, text)
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(remote, Y.encodeStateVector(doc)))
  remote.destroy()
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('outline move history UI', () => {
  it('allows a block to be dropped into a gap between outline rows', async () => {
    const initial = '# A\n\n# B\n\n# C'
    const { doc, outlineHost, view } = mountOutline(initial)
    const dragHandle = outlineHost.querySelector<HTMLButtonElement>(
      '[aria-label="Move A"]',
    )
    const gap = outlineHost.querySelector<HTMLElement>(
      `[data-outline-gap="${String(initial.indexOf('# C'))}"]`,
    )
    if (!dragHandle || !gap)
      throw new Error('The block drag source or outline gap is missing')

    await act(async () => {
      await userEvent.dragAndDrop(dragHandle, gap)
    })

    const readOutput = () => ({
      body: getBody(doc).toJSON(),
      editor: view.state.doc.toString(),
    })
    expect(readOutput()).toEqual({
      body: '# B\n\n# A\n\n# C',
      editor: '# B\n\n# A\n\n# C',
    })
  })

  it('shows an undo-specific message after a remote edit blocks move undo', async () => {
    const initial = '# First\n\nbody\n\n# Second\n\ntail\n'
    const { body, doc, history, outlineHost, view } = mountOutline(initial)
    const moveAccepted = history
      .move({ from: 0, destination: body.length }, view)
      .isOk()
    const afterMove = body.toJSON()
    act(() => {
      applyRemoteInsertion(doc, 0, 'R\n\n')
    })
    const afterRemoteEdit = body.toJSON()
    await pressUndo(view)

    const readOutput = () => ({
      moveAccepted,
      afterMove,
      afterRemoteEdit,
      afterUndo: body.toJSON(),
      alert: outlineHost.querySelector('[role="alert"]')?.textContent ?? null,
    })
    expect(readOutput()).toEqual({
      moveAccepted: true,
      afterMove: '# Second\n\ntail\n\n# First\n\nbody\n',
      afterRemoteEdit: 'R\n\n# Second\n\ntail\n\n# First\n\nbody\n',
      afterUndo: 'R\n\n# Second\n\ntail\n\n# First\n\nbody\n',
      alert: '元に戻せませんでした。',
    })
  })

  it('shows a redo-specific message after a remote edit blocks move redo', async () => {
    const initial = '# First\n\n# Second\n'
    const { body, doc, history, outlineHost, view } = mountOutline(initial)
    const moveAccepted = history
      .move({ from: initial.indexOf('# Second'), destination: 0 }, view)
      .isOk()
    const afterMove = body.toJSON()
    await pressUndo(view)
    const afterUndo = body.toJSON()
    act(() => {
      applyRemoteInsertion(doc, 0, 'R\n\n')
    })
    const afterRemoteEdit = body.toJSON()
    await pressRedo(view)

    const readOutput = () => ({
      moveAccepted,
      afterMove,
      afterUndo,
      afterRemoteEdit,
      afterRedo: body.toJSON(),
      alert: outlineHost.querySelector('[role="alert"]')?.textContent ?? null,
    })
    expect(readOutput()).toEqual({
      moveAccepted: true,
      afterMove: '# Second\n\n# First\n',
      afterUndo: initial,
      afterRemoteEdit: 'R\n\n# First\n\n# Second\n',
      afterRedo: 'R\n\n# First\n\n# Second\n',
      alert: 'やり直せませんでした。',
    })
  })
})
