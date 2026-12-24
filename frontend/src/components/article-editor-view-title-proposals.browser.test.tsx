import '#index.css'

import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import * as Y from 'yjs'

import { getBody, setBody } from '#article/body'
import { ArticleEditorView } from '#components/article-editor-view'
import { storedProposalExtension } from '#editor/stored-proposal-extension'
import { altLabel } from '#lib/key-labels'

let host: HTMLDivElement
let root: Root
let doc: Y.Doc
let setTitle: (title: string) => void

const body = 'First paragraph.\n\nSecond paragraph.\n'

function writeBodyProposal(id: string, original: string) {
  const from = body.indexOf(original)
  const position = (index: number, assoc: number): unknown =>
    Y.relativePositionToJSON(
      Y.createRelativePositionFromTypeIndex(getBody(doc), index, assoc),
    )
  doc.getMap('proposals').set(
    id,
    new Y.Map(
      Object.entries({
        from: position(from, 1),
        to: position(from + original.length, -1),
        original,
        replacement: `${original} Revised.`,
        note: id,
        status: 'pending',
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
    ),
  )
}

function writeTitleProposal(
  id: string,
  {
    original = 'Old title',
    replacement = `${id} title`,
    createdAt = '2026-12-01T00:00:00.000Z',
  } = {},
) {
  act(() => {
    doc.getMap('titleProposals').set(
      id,
      new Y.Map(
        Object.entries({
          original,
          replacement,
          note: id,
          status: 'pending',
          createdAt,
        }),
      ),
    )
  })
}

function render({
  title = 'Old title',
  layout = 'desktop',
  saves = true,
}: {
  title?: string
  layout?: 'desktop' | 'mobile'
  saves?: boolean
} = {}) {
  function Harness() {
    const [currentTitle, setCurrentTitle] = useState(title)
    setTitle = setCurrentTitle
    return (
      <ArticleEditorView
        articleId="article-title-proposals"
        doc={doc}
        editorExtensions={() => [storedProposalExtension(doc)]}
        exportActive={false}
        layout={layout}
        onBack={() => {}}
        onCloseExport={() => {}}
        onOpenExport={() => {}}
        onOpenSettings={() => {}}
        onTitleChange={(nextTitle) => {
          if (saves) setCurrentTitle(nextTitle)
          return saves
        }}
        title={currentTitle}
      />
    )
  }
  act(() => {
    root.render(<Harness />)
  })
}

function titleInput() {
  return host.querySelector<HTMLInputElement>('input[aria-label="タイトル"]')
}

/** What the writer can see about the suggestions, so one assertion covers the whole screen. */
function screen() {
  return {
    input: titleInput()?.value,
    marked: host.querySelector('[aria-label="タイトルの提案を開く"]') !== null,
    diff: host.querySelector('[aria-label="タイトルの提案"]')?.textContent,
    actions: Array.from(
      host.querySelectorAll('[aria-label="提案の操作"]'),
      (bar) => bar.textContent,
    ),
  }
}

function statuses(map: 'titleProposals' | 'proposals') {
  return Object.fromEntries(
    [...doc.getMap<Y.Map<unknown>>(map)].map(([id, data]) => [
      id,
      data.get('status'),
    ]),
  )
}

async function expectScreen(expected: ReturnType<typeof screen>) {
  await vi.waitFor(() => {
    expect(screen()).toEqual(expected)
  })
}

async function press(keys: string) {
  await act(async () => {
    await userEvent.keyboard(keys)
  })
}

async function click(name: string) {
  await act(async () => {
    await userEvent.click(page.getByRole('button', { name, exact: true }))
  })
}

async function openFromInput() {
  await vi.waitFor(() => {
    expect(screen().marked).toBe(true)
  })
  act(() => {
    titleInput()?.focus()
  })
  await press('{Tab}')
}

const nextKey = '{Alt>}]{/Alt}'

const closed = (input: string, marked = true) => ({
  input,
  marked,
  diff: undefined,
  actions: [],
})

/** The text of the inline action bar, which offers to move only when there is a count. */
const bar = (target: string, note: string, count = '') =>
  `${target}${count}${note}${count === '' ? '' : `${altLabel}] 次の提案`}却下 Esc採用 Tab`

const titleBar = (note: string, count?: string) =>
  bar('タイトルを置き換え', note, count)

/** The text of the phone sheet. */
const sheet = (target: string, note: string, count: string) =>
  `${target}‹${count}›${note}却下採用`

const openedTitle = (diff: string, action: string) => ({
  input: undefined,
  marked: false,
  diff,
  actions: [action],
})

const inBody = (action: string) => ({
  ...closed('Old title'),
  actions: [action],
})

const outcome = () => ({
  screen: screen(),
  statuses: statuses('titleProposals'),
})

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  await page.viewport(1280, 800)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  doc = new Y.Doc()
  setBody(doc, body)
})

afterEach(() => {
  act(() => {
    root.unmount()
  })
  host.remove()
  doc.destroy()
  vi.unstubAllGlobals()
})

describe('title suggestions in the article editor', () => {
  it('accepts the newest suggestion with Tab and rejects the rest', async () => {
    writeTitleProposal('older')
    writeTitleProposal('newer', { createdAt: '2026-12-02T00:00:00.000Z' })
    render()

    await openFromInput()
    const afterOpen = screen()
    await press('{Tab}')

    await expectScreen(closed('newer title', false))
    const readOutput = () => ({ afterOpen, ...outcome() })
    expect(readOutput()).toEqual({
      afterOpen: openedTitle('Oldnewer title', titleBar('newer', ' · 1 / 2')),
      screen: closed('newer title', false),
      statuses: { older: 'rejected', newer: 'accepted' },
    })
  })

  it.each([
    {
      name: 'shows the older one after rejecting the newest',
      keys: ['{Escape}'],
      shown: openedTitle('Oldolder title', titleBar('older')),
      expected: { older: 'pending', newer: 'rejected' },
    },
    {
      name: 'goes back to the newer one after rejecting the last',
      keys: [nextKey, '{Escape}'],
      shown: openedTitle('Oldnewer title', titleBar('newer')),
      expected: { older: 'rejected', newer: 'pending' },
    },
  ])('$name', async ({ keys, shown, expected }) => {
    writeTitleProposal('older')
    writeTitleProposal('newer', { createdAt: '2026-12-02T00:00:00.000Z' })
    render()

    await openFromInput()
    for (const key of keys) await press(key)

    await vi.waitFor(() => {
      expect(outcome()).toEqual({ screen: shown, statuses: expected })
    })
  })

  it('keeps every status when the title cannot be saved', async () => {
    writeTitleProposal('older')
    writeTitleProposal('newer', { createdAt: '2026-12-02T00:00:00.000Z' })
    render({ saves: false })

    await openFromInput()
    await press('{Tab}')

    expect(statuses('titleProposals')).toEqual({
      older: 'pending',
      newer: 'pending',
    })
  })

  it('moves through the title and the body suggestions as one list', async () => {
    writeBodyProposal('first', 'First paragraph.')
    writeTitleProposal('older')
    writeTitleProposal('newer', { createdAt: '2026-12-02T00:00:00.000Z' })
    render()
    const newer = openedTitle('Oldnewer title', titleBar('newer', ' · 1 / 3'))

    await openFromInput()
    await expectScreen(newer)
    await press(nextKey)
    await expectScreen(
      openedTitle('Oldolder title', titleBar('older', ' · 2 / 3')),
    )
    await press(nextKey)
    await expectScreen(inBody(bar('段落を置き換え', 'first', ' · 3 / 3')))
    await press(nextKey)
    await expectScreen(newer)
  })

  it('moves backwards across the title with the phone sheet', async () => {
    await page.viewport(375, 667)
    writeBodyProposal('first', 'First paragraph.')
    writeTitleProposal('title')
    render({ layout: 'mobile' })
    const title = openedTitle(
      'Oldtitle title',
      sheet('タイトルを置き換え', 'title', '1/2'),
    )

    await openFromInput()
    await expectScreen(title)
    await click('前の提案')
    await expectScreen(inBody(sheet('段落を置き換え', 'first', '2/2')))
    await click('前の提案')
    await expectScreen(title)
  })

  it('replaces a rewritten title only when the button is pressed', async () => {
    writeTitleProposal('title', { original: 'Earlier title' })
    render()

    await openFromInput()
    const warned = screen().actions
    await press('{Tab}')
    const afterTab = statuses('titleProposals')
    await click('今の値を置き換える')

    await expectScreen(closed('title title', false))
    const readOutput = () => ({
      warned,
      afterTab,
      statuses: statuses('titleProposals'),
    })
    expect(readOutput()).toEqual({
      warned: [
        '! 提案のあとに書き換えられています。上は今の値との差分です。提案時: Earlier titleタイトルを置き換えtitle却下 Esc今の値を置き換える',
      ],
      afterTab: { title: 'pending' },
      statuses: { title: 'accepted' },
    })
  })

  it('offers to add a title while it stays empty', async () => {
    writeTitleProposal('title', { original: '' })
    render({ title: '' })

    await openFromInput()

    await vi.waitFor(() => {
      expect(screen().actions).toEqual([
        'タイトルを付ける (新規)title却下 Esc採用 Tab',
      ])
    })
  })

  it('hides a suggestion that the title already matches', async () => {
    writeTitleProposal('title', { replacement: 'Same title' })
    render()
    await expectScreen(closed('Old title'))

    act(() => {
      setTitle('Same title')
    })

    await expectScreen(closed('Same title', false))
    expect(statuses('titleProposals')).toEqual({ title: 'pending' })
  })

  it('keeps the field focused when a suggestion arrives while typing', async () => {
    render()
    const input = titleInput()
    act(() => {
      input?.focus()
    })
    await press('{End} draft')

    writeTitleProposal('title')

    await expectScreen(closed('Old title draft'))
    expect(document.activeElement).toBe(input)
  })

  it('closes the title suggestion when the writer returns to the body', async () => {
    writeTitleProposal('title')
    render()
    await openFromInput()

    await act(async () => {
      await userEvent.click(page.getByRole('textbox', { name: '本文' }))
    })

    await expectScreen(closed('Old title'))
  })
})
