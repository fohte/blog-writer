import { EditorView } from '@codemirror/view'
import { act } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { userEvent } from 'vitest/browser'
import * as Y from 'yjs'

import { getBody, listEvidence, readBody } from '#article/index'
import { addSource } from '#article/sources'
import { mountMarkdownEditor } from '#editor/__tests__/markdown-editor-setup.test'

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
  const body = getBody(doc)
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

function readEvidenceCardOutput(
  marker: HTMLButtonElement,
  card: HTMLElement | null,
  doc: Y.Doc,
  host: HTMLElement,
) {
  return {
    markerClass: marker.className,
    cardConnected: card?.isConnected,
    remainingEvidence: [...doc.getMap('evidence').keys()],
    remainingMarkers: host.querySelectorAll('.cm-evidence-marker').length,
  }
}

function readTypingOutput(
  doc: Y.Doc,
  bodyStringifications: number,
  text: string | undefined,
) {
  return {
    bodyStringifications,
    text,
    evidence: listEvidence(doc),
  }
}

function readEditorEvidenceOutput(doc: Y.Doc, host: HTMLElement) {
  return {
    body: readBody(doc),
    evidence: listEvidence(doc).map(({ currentClaim, edited, id }) => ({
      currentClaim,
      edited,
      id,
    })),
    markers: host.querySelectorAll('.cm-evidence-marker').length,
  }
}

async function dispatchHistoryShortcut(
  content: HTMLElement | null,
  action: 'undo' | 'redo',
) {
  const isMac = navigator.platform.includes('Mac')
  const modifier = isMac ? 'Meta' : 'Control'
  const shortcut =
    action === 'undo'
      ? `{${modifier}>}z{/${modifier}}`
      : isMac
        ? '{Meta>}{Shift>}z{/Shift}{/Meta}'
        : '{Control>}y{/Control}'
  content?.focus()
  await userEvent.keyboard(shortcut)
}

function readEvidenceUndoRedoOutput(
  afterMove: ReturnType<typeof readEditorEvidenceOutput>,
  afterUndo: ReturnType<typeof readEditorEvidenceOutput>,
  afterRedo: ReturnType<typeof readEditorEvidenceOutput>,
) {
  return { afterMove, afterUndo, afterRedo }
}

async function mountFootnoteEditor() {
  const body = 'First claim. Second claim. Third claim. Fourth claim.'
  const { doc, host } = mountMarkdownEditor(body)
  const checkedAt = '2026-02-01T00:00:00.000Z'
  const sentences = [
    { claim: 'First claim.', sourceId: 'source-b', verdict: 'supported' },
    { claim: 'Second claim.', sourceId: 'source-b', verdict: 'outdated' },
    { claim: 'Third claim.', sourceId: 'source-a', verdict: 'supported' },
    { claim: 'Fourth claim.', sourceId: 'source-b', verdict: 'supported' },
  ] as const
  act(() => {
    for (const id of ['source-a', 'source-b'])
      addSource(doc, {
        id,
        kind: 'url',
        title: id,
        url: `https://example.invalid/${id}`,
        fileName: null,
        checkedAt,
      })._unsafeUnwrap()
    sentences.forEach(({ claim, sourceId, verdict }, index) => {
      const from = body.indexOf(claim)
      seedEvidence(doc, {
        id: `evidence-${index.toString()}`,
        from,
        to: from + claim.length,
        claim,
        sourceId,
        quote: 'A quoted sentence.',
        verdict,
        checkedAt,
      })
    })
  })
  const readFootnotes = () => ({
    markers: [...host.querySelectorAll('.cm-evidence-marker')].map(
      (marker) => marker.textContent,
    ),
    needsReview: [
      ...host.querySelectorAll('.cm-evidence-text-needs-review'),
    ].map((text) => text.textContent),
  })
  await vi.waitFor(() => {
    if (readFootnotes().markers.length !== 4)
      throw new Error('Footnotes were not rendered')
  })
  return { doc, readFootnotes }
}

describe('MarkdownEditor', () => {
  it('moves selected text through CodeMirror’s internal drag path', () => {
    const markdownText = 'Start target end.'
    const { content, doc } = mountMarkdownEditor(markdownText)
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view) throw new Error('CodeMirror view was not rendered')
    const from = markdownText.indexOf('target')
    view.dispatch({ selection: { anchor: from, head: from + 'target'.length } })
    const transfer = new DataTransfer()
    transfer.setData('text/plain', 'target')
    content?.dispatchEvent(
      new DragEvent('dragstart', {
        bubbles: true,
        cancelable: true,
        dataTransfer: transfer,
      }),
    )
    vi.spyOn(EditorView.prototype, 'posAtCoords').mockReturnValue(0)
    const drop = new DragEvent('drop', {
      bubbles: true,
      cancelable: true,
      dataTransfer: transfer,
    })
    content?.dispatchEvent(drop)

    const readOutput = () => ({
      body: readBody(doc),
      defaultPrevented: drop.defaultPrevented,
    })
    expect(readOutput()).toEqual({
      body: 'targetStart  end.',
      defaultPrevented: true,
    })
  })

  it('shows heading and inline-code markers while the cursor is in their ranges', async () => {
    const markdownText = '## Heading **bold** and `code`'
    const cursorPosition = markdownText.indexOf('code') + 3
    const { content, host } = mountMarkdownEditor(markdownText)
    host.style.width = '800px'
    const view = content ? EditorView.findFromDOM(content) : null
    content?.focus()
    await act(async () => {
      await userEvent.keyboard('{End}{ArrowLeft}{ArrowLeft}')
    })
    const line = host.querySelector<HTMLElement>('.cm-line')
    const lineHeight = line
      ? Number.parseFloat(getComputedStyle(line).lineHeight)
      : Number.NaN

    const readOutput = () => ({
      text: content?.textContent,
      headingClass: host.querySelector('.cm-line')?.className,
      wrapped:
        !line ||
        !Number.isFinite(lineHeight) ||
        line.getBoundingClientRect().height > lineHeight * 1.5,
      selection: view?.state.selection.main.head,
    })

    expect(readOutput()).toEqual({
      text: '## Heading bold and `code`',
      headingClass: 'cm-line cm-md-heading cm-md-heading-2',
      wrapped: false,
      selection: cursorPosition,
    })
  })

  it('accepts additional CodeMirror extensions', () => {
    const { content } = mountMarkdownEditor('body', [
      EditorView.contentAttributes.of({ 'data-extension': 'included' }),
    ])

    expect(content?.getAttribute('data-extension')).toEqual('included')
  })

  it('opens a source card from the sentence marker and removes its evidence', async () => {
    const claim = 'A research sentence.'
    const { doc, host } = mountMarkdownEditor(claim)
    act(() => {
      addSource(doc, {
        id: 'source-example',
        kind: 'url',
        title: 'Example source',
        url: 'https://example.invalid/report',
        fileName: null,
        checkedAt: '2026-02-01T00:00:00.000Z',
        summary: 'A short source summary.',
      })._unsafeUnwrap()
      seedEvidence(doc, {
        id: 'evidence-example',
        from: 0,
        to: claim.length,
        claim,
        sourceId: 'source-example',
        quote: 'A quoted sentence.',
        verdict: 'supported',
        checkedAt: '2026-02-01T00:00:00.000Z',
      })
    })
    await vi.waitFor(() => {
      const rendered = host.querySelector('.cm-evidence-marker')
      if (!rendered) throw new Error('Evidence marker was not rendered')
      return rendered
    })
    const marker = host.querySelector<HTMLButtonElement>('.cm-evidence-marker')
    if (!marker) throw new Error('Evidence marker was not rendered')
    act(() => {
      marker.click()
    })
    const card = host.querySelector<HTMLElement>('.cm-evidence-card')
    const remove = card?.querySelector<HTMLButtonElement>('button')
    if (!remove)
      throw new Error('Evidence card did not render its remove action')
    await act(async () => {
      await userEvent.click(remove)
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          resolve()
        })
      })
    })
    await vi.waitFor(() => {
      if (doc.getMap('evidence').size > 0)
        throw new Error('Evidence was not removed')
    })

    expect(readEvidenceCardOutput(marker, card, doc, host)).toEqual({
      markerClass: 'cm-evidence-marker cm-evidence-supported',
      cardConnected: false,
      remainingEvidence: [],
      remainingMarkers: 0,
    })
  })

  it.each([
    { name: 'the marker is clicked again', closeWithEscape: false },
    { name: 'Escape is pressed', closeWithEscape: true },
  ])('closes an open source card when $name', async (scenario) => {
    const claim = 'A research sentence.'
    const { doc, host } = mountMarkdownEditor(claim)
    act(() => {
      addSource(doc, {
        id: 'source-example',
        kind: 'url',
        title: 'Example source',
        url: 'https://example.invalid/report',
        fileName: null,
        checkedAt: '2026-02-01T00:00:00.000Z',
      })._unsafeUnwrap()
      seedEvidence(doc, {
        id: 'evidence-example',
        from: 0,
        to: claim.length,
        claim,
        sourceId: 'source-example',
        quote: 'A quoted sentence.',
        verdict: 'supported',
        checkedAt: '2026-02-01T00:00:00.000Z',
      })
    })
    await vi.waitFor(() => {
      if (!host.querySelector('.cm-evidence-marker'))
        throw new Error('Evidence marker was not rendered')
    })
    const marker = host.querySelector<HTMLButtonElement>('.cm-evidence-marker')
    if (!marker) throw new Error('Evidence marker was not rendered')
    act(() => {
      marker.click()
    })
    await vi.waitFor(() => {
      if (!host.querySelector('.cm-evidence-card'))
        throw new Error('Evidence card was not opened')
    })
    const card = host.querySelector<HTMLElement>('.cm-evidence-card')
    if (!card) throw new Error('Evidence card was not opened')
    act(() => {
      if (scenario.closeWithEscape)
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      else marker.click()
    })
    await vi.waitFor(() => {
      if (card.isConnected) throw new Error('Evidence card was not closed')
    })

    expect(readEvidenceCardOutput(marker, card, doc, host)).toEqual({
      markerClass: 'cm-evidence-marker cm-evidence-supported',
      cardConnected: false,
      remainingEvidence: ['evidence-example'],
      remainingMarkers: 1,
    })
  })

  it('numbers footnotes per source in reading order and marks sentences that need review', async () => {
    const { readFootnotes } = await mountFootnoteEditor()

    expect(readFootnotes()).toEqual({
      markers: ['[1]', '[?]', '[2]', '[1]'],
      needsReview: ['Second claim.'],
    })
  })

  it('marks a sentence edited after its check for review and renumbers the remaining footnotes', async () => {
    const { doc, readFootnotes } = await mountFootnoteEditor()
    act(() => {
      getBody(doc).insert('First'.length, ' edited')
    })
    await vi.waitFor(() => {
      if (readFootnotes().markers[0] !== '[?]')
        throw new Error('The edited sentence was not marked for review')
    })

    expect(readFootnotes()).toEqual({
      markers: ['[?]', '[?]', '[1]', '[2]'],
      needsReview: ['First edited claim.', 'Second claim.'],
    })
  })

  it('reconfigures extensions without remounting the editor', () => {
    const { content, host, updateExtensions } = mountMarkdownEditor('body')
    updateExtensions([
      EditorView.contentAttributes.of({ 'data-extension': 'included' }),
    ])

    const updatedContent = host.querySelector<HTMLElement>('.cm-content')
    const readOutput = () => ({
      sameContentElement: updatedContent === content,
      text: updatedContent?.textContent,
      extension: updatedContent?.getAttribute('data-extension'),
    })

    expect(readOutput()).toEqual({
      sameContentElement: true,
      text: 'body',
      extension: 'included',
    })
  })

  it('keeps a caller-provided editor height without adding a conflicting height', () => {
    const { host } = mountMarkdownEditor('body', [], undefined, {
      className: 'h-[240px]',
    })
    const readOutput = () => ({
      wrapperClassName: host.querySelector('.relative')?.className,
      editorHostClassName: host.querySelector('.relative > div')?.className,
    })

    expect(readOutput()).toEqual({
      wrapperClassName: 'relative h-[240px]',
      editorHostClassName: 'h-full',
    })
  })

  it('skips body stringification while typing with no evidence', () => {
    const { body, content, doc } = mountMarkdownEditor('A research sentence.')
    const toJSON = vi.spyOn(body, 'toJSON')
    toJSON.mockClear()
    const view = content ? EditorView.findFromDOM(content) : null
    view?.dispatch({ changes: { from: 0, insert: '!' } })

    expect(
      readTypingOutput(doc, toJSON.mock.calls.length, content?.textContent),
    ).toEqual({
      bodyStringifications: 0,
      text: '!A research sentence.',
      evidence: [],
    })
  })

  it('shows the opening Markdown marker when the cursor touches it', () => {
    const { content } = mountMarkdownEditor('**bold**')

    expect(content?.textContent).toEqual('**bold')
  })

  it('shows Markdown markers touched by the selection', () => {
    const { content } = mountMarkdownEditor('**bold**')
    const view = content ? EditorView.findFromDOM(content) : null
    view?.dispatch({ selection: { anchor: 0, head: 8 } })

    expect(content?.textContent).toEqual('**bold**')
  })

  it('preserves positions between separated body edits', () => {
    const { body, doc, editor } = mountMarkdownEditor('red 🦊 middle blue')
    const middle = Y.createRelativePositionFromTypeIndex(body, 9)

    act(() => {
      editor.current?.replaceBody('longer 🦊 middle gold')
    })

    const readOutput = () => ({
      body: body.toJSON(),
      middle: Y.createAbsolutePositionFromRelativePosition(middle, doc)?.index,
    })

    expect(readOutput()).toEqual({
      body: 'longer 🦊 middle gold',
      middle: 12,
    })
  })

  it('undoes a body replacement in one Yjs undo step', async () => {
    const { body, content, editor } = mountMarkdownEditor('red 🦊 middle blue')

    act(() => {
      editor.current?.replaceBody('longer 🦊 middle gold')
    })
    await act(async () => {
      await dispatchHistoryShortcut(content, 'undo')
    })

    expect(body.toJSON()).toEqual('red 🦊 middle blue')
  })

  it('applies a capped body replacement in one Yjs undo step', async () => {
    const unchanged = ' anchor '
    const previous = `${'a'.repeat(4_000)}${unchanged}${'a'.repeat(4_000)}\n`
    const replacement = `${'b'.repeat(4_000)}${unchanged}${'b'.repeat(4_000)}\n`
    const { body, content, editor } = mountMarkdownEditor(previous)

    act(() => {
      editor.current?.replaceBody(replacement)
    })
    const bodyAfterReplace = body.toJSON()
    await act(async () => {
      await dispatchHistoryShortcut(content, 'undo')
    })

    const readOutput = () => ({
      bodyAfterReplace,
      bodyAfterUndo: body.toJSON(),
    })

    expect(readOutput()).toEqual({
      bodyAfterReplace: replacement,
      bodyAfterUndo: previous,
    })
  })

  it('keeps typing before a body replacement in a separate Yjs undo step', async () => {
    const { body, content, editor } = mountMarkdownEditor('original body')
    content?.focus()
    await userEvent.keyboard('{End}')
    await userEvent.keyboard('!')

    act(() => {
      editor.current?.replaceBody('imported body')
    })
    await act(async () => {
      await dispatchHistoryShortcut(content, 'undo')
    })

    expect(body.toJSON()).toEqual('original body!')
  })

  it('restores evidence when a moved section is undone in the editor', async () => {
    const markdown = '# Alpha\n\nFirst sentence.\n\n# Beta\n\nFinal sentence.'
    const claim = 'Final sentence.'
    const { content, doc, history, host } = mountMarkdownEditor(
      markdown,
      [],
      undefined,
      {
        prepareDoc: (doc) => {
          addSource(doc, {
            id: 'source-example',
            kind: 'url',
            title: 'Example source',
            url: 'https://example.invalid/report',
            fileName: null,
            checkedAt: '2026-02-01T00:00:00.000Z',
          })._unsafeUnwrap()
          seedEvidence(doc, {
            id: 'evidence-example',
            from: markdown.indexOf(claim),
            to: markdown.length,
            claim,
            sourceId: 'source-example',
            quote: 'A quoted sentence.',
            verdict: 'supported',
            checkedAt: '2026-02-01T00:00:00.000Z',
          })
        },
      },
    )
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view) throw new Error('CodeMirror view was not rendered')
    act(() => {
      history
        .move(
          {
            from: markdown.indexOf('# Beta'),
            destination: 0,
          },
          view,
        )
        ._unsafeUnwrap()
    })
    await act(async () => {
      await dispatchHistoryShortcut(content, 'undo')
    })

    expect(readEditorEvidenceOutput(doc, host)).toEqual({
      body: markdown,
      evidence: [
        {
          id: 'evidence-example',
          currentClaim: claim,
          edited: false,
        },
      ],
      markers: 1,
    })
  })

  it('restores a hidden evidence range on undo and hides it again on redo', async () => {
    const markdown =
      '# Alpha\n\nFirst sentence.\n\n# Beta\n\nSecond sentence.\n'
    const movedMarkdown =
      '# Beta\n\nSecond sentence.\n\n# Alpha\n\nFirst sentence.\n'
    const claim = 'First sentence.\n\n# Beta\n\nSecond sentence.'
    const from = markdown.indexOf('First sentence.')
    const to = markdown.indexOf('Second sentence.') + 'Second sentence.'.length
    const { content, doc, history, host } = mountMarkdownEditor(
      markdown,
      [],
      undefined,
      {
        prepareDoc: (doc) => {
          addSource(doc, {
            id: 'source-example',
            kind: 'url',
            title: 'Example source',
            url: 'https://example.invalid/report',
            fileName: null,
            checkedAt: '2026-02-01T00:00:00.000Z',
          })._unsafeUnwrap()
          seedEvidence(doc, {
            id: 'evidence-example',
            from,
            to,
            claim,
            sourceId: 'source-example',
            quote: 'A quoted sentence.',
            verdict: 'supported',
            checkedAt: '2026-02-01T00:00:00.000Z',
          })
        },
      },
    )
    const view = content ? EditorView.findFromDOM(content) : null
    if (!view) throw new Error('CodeMirror view was not rendered')
    act(() => {
      history
        .move({ from: 0, destination: markdown.length }, view)
        ._unsafeUnwrap()
    })
    const afterMove = readEditorEvidenceOutput(doc, host)
    await act(async () => {
      await dispatchHistoryShortcut(content, 'undo')
    })
    await vi.waitFor(() => {
      if (
        readBody(doc) !== markdown ||
        host.querySelectorAll('.cm-evidence-marker').length !== 1
      )
        throw new Error('Undo did not restore the hidden evidence')
    })
    const afterUndo = readEditorEvidenceOutput(doc, host)
    await act(async () => {
      await dispatchHistoryShortcut(content, 'redo')
    })
    await vi.waitFor(() => {
      if (
        readBody(doc) !== movedMarkdown ||
        host.querySelectorAll('.cm-evidence-marker').length !== 0
      )
        throw new Error('Redo did not hide the evidence again')
    })

    expect(
      readEvidenceUndoRedoOutput(
        afterMove,
        afterUndo,
        readEditorEvidenceOutput(doc, host),
      ),
    ).toEqual({
      afterMove: {
        body: movedMarkdown,
        evidence: [],
        markers: 0,
      },
      afterUndo: {
        body: markdown,
        evidence: [
          {
            id: 'evidence-example',
            currentClaim: claim,
            edited: false,
          },
        ],
        markers: 1,
      },
      afterRedo: {
        body: movedMarkdown,
        evidence: [],
        markers: 0,
      },
    })
  })
})
