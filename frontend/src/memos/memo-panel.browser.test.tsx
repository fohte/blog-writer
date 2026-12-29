import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import * as Y from 'yjs'

import {
  addMemo,
  dismissMemo,
  listMemos,
  readBody,
  setBody,
} from '#article/index'
import { ArticleBody } from '#components/article-body'
import { useWriteMemo } from '#hooks/use-write-memo'
import { MemoPanel } from '#memos/memo-panel'

const memoMocks = vi.hoisted(() => ({
  failNextDismiss: false,
}))

vi.mock('#article/index', async (importOriginal) => {
  const actual = await importOriginal<typeof import('#article/index')>()

  return {
    ...actual,
    dismissMemo: (...args: Parameters<typeof actual.dismissMemo>) => {
      if (!memoMocks.failNextDismiss) return actual.dismissMemo(...args)

      memoMocks.failNextDismiss = false
      return actual.dismissMemo(args[0], 'missing-memo')
    },
  }
})

let host: HTMLDivElement | undefined
let root: Root | undefined

const mountMemoPanel = (
  doc: Y.Doc,
  isMobile = false,
  onClose: () => void = () => {},
) => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)

  act(() => {
    root?.render(<MemoPanel doc={doc} isMobile={isMobile} onClose={onClose} />)
  })
}

function MemoPanelWithWriteMemo({ doc }: { doc: Y.Doc }) {
  const writeMemo = useWriteMemo(() => {})

  return (
    <>
      <ArticleBody
        empty
        loading={false}
        onDecidePremise={() => {}}
        onTitleChange={() => {}}
        onWriteMemo={writeMemo}
        title="A fresh draft"
      />
      <MemoPanel doc={doc} isMobile={false} onClose={() => {}} />
    </>
  )
}

const mountMemoPanelWithWriteMemo = (doc: Y.Doc) => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)

  act(() => {
    root?.render(<MemoPanelWithWriteMemo doc={doc} />)
  })
}

const clickButton = (name: string) => {
  const button = [...document.body.querySelectorAll('button')].find(
    (candidate) => candidate.textContent.trim() === name,
  )
  if (!button) throw new Error(`The button ${name} is missing`)
  act(() => {
    button.click()
  })
}

const openMemoMenu = (memoId: string) => {
  const trigger = host?.querySelector<HTMLButtonElement>(
    `[data-memo-id="${memoId}"] [aria-label^="メモ「"]`,
  )
  if (!trigger) throw new Error(`The memo menu of ${memoId} is missing`)
  act(() => {
    trigger.click()
  })
}

const openMemo = (memoId: string) => {
  const trigger = host?.querySelector<HTMLButtonElement>(
    `[data-memo-id="${memoId}"] [data-memo-open]`,
  )
  if (!trigger) throw new Error(`The memo ${memoId} is missing`)
  act(() => {
    trigger.click()
  })
}

const openDeletedMemos = () => {
  const trigger = [...(host?.querySelectorAll('button') ?? [])].find((button) =>
    button.textContent.includes('削除したメモ'),
  )
  if (!trigger) throw new Error('The deleted memo toggle is missing')
  act(() => {
    trigger.click()
  })
}

const submitDraft = async (value: string) => {
  const input = page.getByRole('textbox', { name: 'メモを足す' })
  await userEvent.fill(input, value)
  await userEvent.keyboard('{Enter}')
}

const readPanelOutput = (doc: Y.Doc, generatedId?: string) => {
  const deletedToggle = [...(host?.querySelectorAll('button') ?? [])].find(
    (button) => button.textContent.includes('削除したメモ'),
  )

  return {
    memos: listMemos(doc).map(({ id, title, contentText, order, state }) => ({
      id: id === generatedId ? 'generated-id' : id,
      text:
        title.length === 0
          ? contentText
          : `${title}${contentText.length > 0 ? `\n${contentText}` : ''}`,
      order,
      state,
    })),
    activeRows: [
      ...(host?.querySelectorAll('[aria-label="メモ一覧"] [data-memo-open]') ??
        []),
    ].map((item) => item.textContent),
    activeEmptyMessage:
      host?.querySelector('[data-empty-memos]')?.textContent ?? null,
    deletedRows: [
      ...(host?.querySelectorAll(
        '[aria-label="削除したメモ一覧"] [data-memo-row-label]',
      ) ?? []),
    ].map((item) => item.textContent),
    deletedToggleVisible: deletedToggle !== undefined,
    deletedExpanded: deletedToggle?.getAttribute('aria-expanded') === 'true',
    deletedIcon:
      deletedToggle?.querySelector('[aria-hidden="true"]')?.textContent ?? null,
    draft: host?.querySelector<HTMLInputElement>('#new-memo')?.value,
    alert: host?.querySelector('[role="alert"]')?.textContent,
  }
}

const readDetailOutput = () => {
  const detail = host?.querySelector<HTMLElement>('[aria-label="メモの詳細"]')
  const title = detail?.querySelector<HTMLInputElement>(
    '[aria-label="メモのタイトル"]',
  )

  return {
    isOpen: detail !== null && detail !== undefined,
    backLabel: detail?.querySelector('header button')?.textContent ?? null,
    title: title?.value ?? null,
    titlePlaceholder: title?.getAttribute('placeholder') ?? null,
    readOnlyBody:
      detail?.querySelector('[aria-label="メモの本文"]')?.textContent ?? null,
    editorVisible:
      detail?.querySelector('.cm-editor') !== null &&
      detail?.querySelector('.cm-editor') !== undefined,
    deleteVisible: [...(detail?.querySelectorAll('button') ?? [])].some(
      (button) => button.textContent.trim() === '削除',
    ),
  }
}

const readMemoStorageOutput = (doc: Y.Doc, generatedId?: string) => {
  const memoId = listMemos(doc)[0]?.id
  const memo = doc.getMap<Y.Map<unknown>>('memos').get(memoId ?? '')
  const content = memo?.get('content')

  return {
    title: memo?.get('title'),
    content: content instanceof Y.Text ? content.toJSON() : null,
    legacyText: memo?.get('text') ?? null,
    panel: readPanelOutput(doc, generatedId),
  }
}

const readLegacyMemoOutput = (
  doc: Y.Doc,
  readOnly: ReturnType<typeof readDetailOutput>,
  editable: ReturnType<typeof readDetailOutput>,
) => ({
  readOnly,
  editable,
  list: readPanelOutput(doc),
})

const readDetailAndPanelOutput = (doc: Y.Doc) => ({
  detail: readDetailOutput(),
  panel: readPanelOutput(doc),
})

const readMemoWriteOutput = () => ({
  detailOpen: host?.querySelector('[aria-label="メモの詳細"]') !== null,
  listVisible: host?.querySelector('[aria-label="メモ一覧"]') !== null,
  focusedElementId: document.activeElement?.id,
})

const readPhoneDetailOutput = (
  doc: Y.Doc,
  detail: {
    backLabel: string | null
    fullScreen: boolean
    title: string | null
    storedTitle: string | undefined
  },
) => ({
  detail,
  list: readPanelOutput(doc),
})

const readMemoEvidenceOutput = (doc: Y.Doc) => ({
  markers: host?.querySelectorAll('.cm-evidence-marker').length,
  memoContent: listMemos(doc)[0]?.content?.toJSON(),
})

const readMemoHistoryOutput = (
  doc: Y.Doc,
  afterLocal: string | undefined,
  afterRemote: string | undefined,
  afterUndo: string | undefined,
) => ({
  afterLocal,
  afterRemote,
  afterUndo,
  afterRedo: listMemos(doc)[0]?.content?.toJSON(),
  articleBody: readBody(doc),
})

const readMoveMenuOutput = (doc: Y.Doc) => ({
  menuOpen: document.body.querySelector('[role="menu"]') !== null,
  panel: readPanelOutput(doc),
})

beforeEach(() => {
  memoMocks.failNextDismiss = false
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

afterEach(() => {
  act(() => {
    root?.unmount()
  })
  root = undefined
  host?.remove()
  host = undefined
  vi.unstubAllGlobals()
})

describe('MemoPanel', () => {
  it('adds a memo with Enter and clears the draft', async () => {
    const doc = new Y.Doc()
    mountMemoPanel(doc)
    await submitDraft('記事の導入を簡潔にする')
    const generatedId = listMemos(doc)[0]?.id

    expect(readPanelOutput(doc, generatedId)).toEqual({
      memos: [
        {
          id: 'generated-id',
          text: '記事の導入を簡潔にする',
          order: 0,
          state: { kind: 'unorganized' },
        },
      ],
      activeRows: ['記事の導入を簡潔にする'],
      activeEmptyMessage: null,
      deletedRows: [],
      deletedToggleVisible: false,
      deletedExpanded: false,
      deletedIcon: null,
      draft: '',
      alert: undefined,
    })
  })

  it('stores a one-line draft as the title and initializes Y.Text content', async () => {
    const doc = new Y.Doc()
    mountMemoPanel(doc)
    await submitDraft('A short title')
    const generatedId = listMemos(doc)[0]?.id

    expect(readMemoStorageOutput(doc, generatedId)).toEqual({
      title: 'A short title',
      content: '',
      legacyText: null,
      panel: {
        memos: [
          {
            id: 'generated-id',
            text: 'A short title',
            order: 0,
            state: { kind: 'unorganized' },
          },
        ],
        activeRows: ['A short title'],
        activeEmptyMessage: null,
        deletedRows: [],
        deletedToggleVisible: false,
        deletedExpanded: false,
        deletedIcon: null,
        draft: '',
        alert: undefined,
      },
    })
  })

  it('ignores Enter while the draft is blank', async () => {
    const doc = new Y.Doc()
    mountMemoPanel(doc)
    await submitDraft('   ')

    expect(readPanelOutput(doc)).toEqual({
      memos: [],
      activeRows: [],
      activeEmptyMessage: 'メモはありません。',
      deletedRows: [],
      deletedToggleVisible: false,
      deletedExpanded: false,
      deletedIcon: null,
      draft: '   ',
      alert: undefined,
    })
  })

  it('uses the phone memo placeholder and accessible name', () => {
    const doc = new Y.Doc()
    mountMemoPanel(doc, true)

    const input = host?.querySelector<HTMLInputElement>('#new-memo')
    if (!input) throw new Error('The memo input is missing')

    const readPhoneInput = () => ({
      placeholder: input.getAttribute('placeholder'),
      ariaLabel: input.getAttribute('aria-label'),
    })

    expect(readPhoneInput()).toEqual({
      placeholder: 'メモを足す',
      ariaLabel: 'メモを足す',
    })
  })

  it('opens an unconverted memo read only and switches it after conversion arrives', () => {
    const doc = new Y.Doc()
    const memo = new Y.Map<unknown>()
    memo.set('text', 'A legacy note with its full body.')
    memo.set('order', 0)
    doc.getMap<Y.Map<unknown>>('memos').set('memo-legacy', memo)
    mountMemoPanel(doc)
    openMemo('memo-legacy')

    const readOnly = readDetailOutput()
    const content = new Y.Text()
    act(() => {
      doc.transact(() => {
        memo.set('title', 'Converted title')
        memo.set('content', content)
        content.insert(0, 'Converted body.')
      })
    })

    const editable = readDetailOutput()
    clickButton('‹ 一覧')

    expect(readLegacyMemoOutput(doc, readOnly, editable)).toEqual({
      readOnly: {
        isOpen: true,
        backLabel: '‹ 一覧',
        title: null,
        titlePlaceholder: null,
        readOnlyBody: 'A legacy note with its full body.',
        editorVisible: false,
        deleteVisible: false,
      },
      editable: {
        isOpen: true,
        backLabel: '‹ 一覧',
        title: 'Converted title',
        titlePlaceholder: 'タイトル',
        readOnlyBody: 'Converted body.',
        editorVisible: true,
        deleteVisible: true,
      },
      list: {
        memos: [
          {
            id: 'memo-legacy',
            text: 'Converted title\nConverted body.',
            order: 0,
            state: { kind: 'unorganized' },
          },
        ],
        activeRows: ['Converted titleConverted body.'],
        activeEmptyMessage: null,
        deletedRows: [],
        deletedToggleVisible: false,
        deletedExpanded: false,
        deletedIcon: null,
        draft: '',
        alert: undefined,
      },
    })
  })

  it('switches a legacy memo with a 61-character first line to editable when content arrives', () => {
    const doc = new Y.Doc()
    const legacyText = 'a'.repeat(61)
    const memo = new Y.Map<unknown>()
    memo.set('text', legacyText)
    memo.set('order', 0)
    doc.getMap<Y.Map<unknown>>('memos').set('memo-long-legacy', memo)
    mountMemoPanel(doc)
    openMemo('memo-long-legacy')

    const readOnly = readDetailOutput()
    const content = new Y.Text()
    act(() => {
      doc.transact(() => {
        memo.set('title', '')
        memo.set('content', content)
        content.insert(0, legacyText)
      })
    })

    const editable = readDetailOutput()
    clickButton('‹ 一覧')

    expect(readLegacyMemoOutput(doc, readOnly, editable)).toEqual({
      readOnly: {
        isOpen: true,
        backLabel: '‹ 一覧',
        title: null,
        titlePlaceholder: null,
        readOnlyBody: legacyText,
        editorVisible: false,
        deleteVisible: false,
      },
      editable: {
        isOpen: true,
        backLabel: '‹ 一覧',
        title: '',
        titlePlaceholder: 'タイトル',
        readOnlyBody: legacyText,
        editorVisible: true,
        deleteVisible: true,
      },
      list: {
        memos: [
          {
            id: 'memo-long-legacy',
            text: legacyText,
            order: 0,
            state: { kind: 'unorganized' },
          },
        ],
        activeRows: [legacyText],
        activeEmptyMessage: null,
        deletedRows: [],
        deletedToggleVisible: false,
        deletedExpanded: false,
        deletedIcon: null,
        draft: '',
        alert: undefined,
      },
    })
  })

  it('returns to the memo list and focuses the input after clicking “メモを書く” from a detail', async () => {
    const doc = new Y.Doc()
    addMemo(doc, { id: 'memo-a', text: 'A title\n\nA body.', order: 0 })
    mountMemoPanelWithWriteMemo(doc)
    openMemo('memo-a')

    await act(async () => {
      await userEvent.click(page.getByRole('button', { name: 'メモを書く' }))
    })

    expect(readMemoWriteOutput()).toEqual({
      detailOpen: false,
      listVisible: true,
      focusedElementId: 'new-memo',
    })
  })

  it('returns to the memo list and focuses the input after the memo shortcut from a detail', async () => {
    const doc = new Y.Doc()
    addMemo(doc, { id: 'memo-a', text: 'A title\n\nA body.', order: 0 })
    mountMemoPanelWithWriteMemo(doc)
    openMemo('memo-a')
    const modifier = navigator.platform.includes('Mac') ? 'Meta' : 'Control'

    await act(async () => {
      await userEvent.keyboard(`{${modifier}>}{Shift>}M{/Shift}{/${modifier}}`)
    })

    expect(readMemoWriteOutput()).toEqual({
      detailOpen: false,
      listVisible: true,
      focusedElementId: 'new-memo',
    })
  })

  it('returns to the memo list when another client deletes the open memo', () => {
    const doc = new Y.Doc()
    addMemo(doc, { id: 'memo-a', text: 'A title\n\nA body.', order: 0 })
    const remoteDoc = new Y.Doc()
    Y.applyUpdate(remoteDoc, Y.encodeStateAsUpdate(doc))
    const stateVector = Y.encodeStateVector(doc)
    mountMemoPanel(doc)
    openMemo('memo-a')
    act(() => {
      dismissMemo(remoteDoc, 'memo-a')
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(remoteDoc, stateVector))
    })

    expect(readDetailAndPanelOutput(doc)).toEqual({
      detail: {
        isOpen: false,
        backLabel: null,
        title: null,
        titlePlaceholder: null,
        readOnlyBody: null,
        editorVisible: false,
        deleteVisible: false,
      },
      panel: {
        memos: [
          {
            id: 'memo-a',
            text: 'A title\nA body.',
            order: 0,
            state: { kind: 'dismissed' },
          },
        ],
        activeRows: [],
        activeEmptyMessage: 'メモはありません。',
        deletedRows: [],
        deletedToggleVisible: true,
        deletedExpanded: false,
        deletedIcon: '▸',
        draft: '',
        alert: undefined,
      },
    })
  })

  it('deletes a memo from its detail view and returns to the list', () => {
    const doc = new Y.Doc()
    addMemo(doc, { id: 'memo-a', text: 'A title\n\nA body.', order: 0 })
    mountMemoPanel(doc)
    openMemo('memo-a')
    clickButton('削除')

    expect(readDetailAndPanelOutput(doc)).toEqual({
      detail: {
        isOpen: false,
        backLabel: null,
        title: null,
        titlePlaceholder: null,
        readOnlyBody: null,
        editorVisible: false,
        deleteVisible: false,
      },
      panel: {
        memos: [
          {
            id: 'memo-a',
            text: 'A title\nA body.',
            order: 0,
            state: { kind: 'dismissed' },
          },
        ],
        activeRows: [],
        activeEmptyMessage: 'メモはありません。',
        deletedRows: [],
        deletedToggleVisible: true,
        deletedExpanded: false,
        deletedIcon: '▸',
        draft: '',
        alert: undefined,
      },
    })
  })

  it('opens an editable phone detail in a full-screen layer', async () => {
    const doc = new Y.Doc()
    addMemo(doc, { id: 'memo-a', text: 'Old title\n\nBody.', order: 0 })
    mountMemoPanel(doc, true)
    openMemo('memo-a')
    await userEvent.fill(
      page.getByRole('textbox', { name: 'メモのタイトル' }),
      'Updated title',
    )

    const detail = host?.querySelector<HTMLElement>('[aria-label="メモの詳細"]')
    const title = detail?.querySelector<HTMLInputElement>(
      '[aria-label="メモのタイトル"]',
    )
    const detailOutput = {
      backLabel: detail?.querySelector('header button')?.textContent ?? null,
      fullScreen: detail?.classList.contains('fixed') ?? false,
      title: title?.value ?? null,
      storedTitle: listMemos(doc)[0]?.title,
    }
    clickButton('‹ メモ')

    expect(readPhoneDetailOutput(doc, detailOutput)).toEqual({
      detail: {
        backLabel: '‹ メモ',
        fullScreen: true,
        title: 'Updated title',
        storedTitle: 'Updated title',
      },
      list: {
        memos: [
          {
            id: 'memo-a',
            text: 'Updated title\nBody.',
            order: 0,
            state: { kind: 'unorganized' },
          },
        ],
        activeRows: ['Updated titleBody.'],
        activeEmptyMessage: null,
        deletedRows: [],
        deletedToggleVisible: false,
        deletedExpanded: false,
        deletedIcon: null,
        draft: '',
        alert: undefined,
      },
    })
  })

  it('closes the phone memo detail and returns to the article', () => {
    const doc = new Y.Doc()
    let closed = false
    addMemo(doc, { id: 'memo-a', text: 'A title\n\nA body.', order: 0 })
    mountMemoPanel(doc, true, () => {
      closed = true
    })
    openMemo('memo-a')
    clickButton('閉じる')

    expect(closed).toEqual(true)
  })

  it('does not show article evidence in a memo Markdown body', () => {
    const doc = new Y.Doc()
    const articleClaim = 'Article claim.'
    setBody(doc, articleClaim)
    const evidence = new Y.Map<unknown>()
    const body = doc.getText('body')
    evidence.set(
      'from',
      Y.relativePositionToJSON(
        Y.createRelativePositionFromTypeIndex(body, 0, 1),
      ),
    )
    evidence.set(
      'to',
      Y.relativePositionToJSON(
        Y.createRelativePositionFromTypeIndex(body, articleClaim.length, -1),
      ),
    )
    evidence.set('claim', articleClaim)
    evidence.set('sourceId', null)
    evidence.set('quote', 'An example claim.')
    evidence.set('verdict', 'supported')
    evidence.set('checkedAt', '2026-01-02T03:04:05.000Z')
    doc.getMap<Y.Map<unknown>>('evidence').set('evidence-a', evidence)
    addMemo(doc, {
      id: 'memo-a',
      text: `A title\n\n${articleClaim}`,
      order: 0,
    })
    mountMemoPanel(doc)
    openMemo('memo-a')

    expect(readMemoEvidenceOutput(doc)).toEqual({
      markers: 0,
      memoContent: articleClaim,
    })
  })

  it('shows a title and body excerpt for a memo with multiple lines', () => {
    const doc = new Y.Doc()
    addMemo(doc, {
      id: 'memo-a',
      text: ['最初の行です。', '次の行には補足を書きます。'].join('\n'),
      order: 0,
    })
    mountMemoPanel(doc)

    expect(readPanelOutput(doc)).toEqual({
      memos: [
        {
          id: 'memo-a',
          text: '最初の行です。\n次の行には補足を書きます。',
          order: 0,
          state: { kind: 'unorganized' },
        },
      ],
      activeRows: ['最初の行です。次の行には補足を書きます。'],
      activeEmptyMessage: null,
      deletedRows: [],
      deletedToggleVisible: false,
      deletedExpanded: false,
      deletedIcon: null,
      draft: '',
      alert: undefined,
    })
  })

  it('refreshes a memo row excerpt after a remote content edit', () => {
    const doc = new Y.Doc()
    addMemo(doc, {
      id: 'memo-a',
      text: 'A title\n\nOriginal body.',
      order: 0,
    })
    const remoteDoc = new Y.Doc()
    Y.applyUpdate(remoteDoc, Y.encodeStateAsUpdate(doc))
    const remoteMemo = remoteDoc.getMap<Y.Map<unknown>>('memos').get('memo-a')
    const remoteContent = remoteMemo?.get('content')
    if (!(remoteContent instanceof Y.Text))
      throw new Error('The remote memo content is missing')
    const stateVector = Y.encodeStateVector(doc)
    mountMemoPanel(doc)

    act(() => {
      remoteContent.insert(remoteContent.length, ' Remote update.')
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(remoteDoc, stateVector))
    })

    expect(readPanelOutput(doc)).toEqual({
      memos: [
        {
          id: 'memo-a',
          text: 'A title\nOriginal body. Remote update.',
          order: 0,
          state: { kind: 'unorganized' },
        },
      ],
      activeRows: ['A titleOriginal body. Remote update.'],
      activeEmptyMessage: null,
      deletedRows: [],
      deletedToggleVisible: false,
      deletedExpanded: false,
      deletedIcon: null,
      draft: '',
      alert: undefined,
    })
  })

  it('merges remote body edits and keeps undo and redo scoped to the memo', async () => {
    const doc = new Y.Doc()
    setBody(doc, 'Article body.')
    addMemo(doc, {
      id: 'memo-a',
      text: 'A title\n\nMemo body.',
      order: 0,
    })
    const remoteDoc = new Y.Doc()
    Y.applyUpdate(remoteDoc, Y.encodeStateAsUpdate(doc))
    const remoteMemo = remoteDoc.getMap<Y.Map<unknown>>('memos').get('memo-a')
    const remoteContent = remoteMemo?.get('content')
    if (!(remoteContent instanceof Y.Text))
      throw new Error('The remote memo content is missing')

    mountMemoPanel(doc)
    openMemo('memo-a')
    const editor = host?.querySelector<HTMLElement>('.cm-content')
    if (!editor) throw new Error('The memo editor is missing')
    await act(async () => {
      await userEvent.click(editor)
      await userEvent.keyboard('{End}')
      await userEvent.keyboard(' local')
    })
    const afterLocal = listMemos(doc)[0]?.content?.toJSON()

    act(() => {
      remoteContent.insert(0, 'remote ')
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(remoteDoc))
    })
    const afterRemote = listMemos(doc)[0]?.content?.toJSON()

    const isMac = navigator.platform.includes('Mac')
    const modifier = isMac ? 'Meta' : 'Control'
    await act(async () => {
      editor.focus()
      await userEvent.keyboard(`{${modifier}>}z{/${modifier}}`)
    })
    const afterUndo = listMemos(doc)[0]?.content?.toJSON()
    await act(async () => {
      editor.focus()
      await userEvent.keyboard(
        isMac ? '{Meta>}{Shift>}z{/Shift}{/Meta}' : '{Control>}y{/Control}',
      )
    })

    expect(
      readMemoHistoryOutput(doc, afterLocal, afterRemote, afterUndo),
    ).toEqual({
      afterLocal: 'Memo body. local',
      afterRemote: 'remote Memo body. local',
      afterUndo: 'remote Memo body.',
      afterRedo: 'remote Memo body. local',
      articleBody: 'Article body.',
    })
  })

  it.each([
    { direction: 'up', memoId: 'memo-b', action: '上へ' },
    { direction: 'down', memoId: 'memo-a', action: '下へ' },
  ])(
    'moves active memos $direction while leaving deleted memos in the deleted list',
    ({ memoId, action }) => {
      const doc = new Y.Doc()
      addMemo(doc, { id: 'memo-a', text: '最初の案', order: 0 })
      addMemo(doc, { id: 'memo-x', text: '削除済みの案', order: 1 })
      addMemo(doc, { id: 'memo-b', text: '次の案', order: 2 })
      dismissMemo(doc, 'memo-x')
      mountMemoPanel(doc)

      openMemoMenu(memoId)
      clickButton(action)

      expect(readPanelOutput(doc)).toEqual({
        memos:
          action === '上へ'
            ? [
                {
                  id: 'memo-b',
                  text: '次の案',
                  order: 0,
                  state: { kind: 'unorganized' },
                },
                {
                  id: 'memo-a',
                  text: '最初の案',
                  order: 1,
                  state: { kind: 'unorganized' },
                },
                {
                  id: 'memo-x',
                  text: '削除済みの案',
                  order: 2,
                  state: { kind: 'dismissed' },
                },
              ]
            : [
                {
                  id: 'memo-x',
                  text: '削除済みの案',
                  order: 0,
                  state: { kind: 'dismissed' },
                },
                {
                  id: 'memo-b',
                  text: '次の案',
                  order: 1,
                  state: { kind: 'unorganized' },
                },
                {
                  id: 'memo-a',
                  text: '最初の案',
                  order: 2,
                  state: { kind: 'unorganized' },
                },
              ],
        activeRows: ['次の案', '最初の案'],
        activeEmptyMessage: null,
        deletedRows: [],
        deletedToggleVisible: true,
        deletedExpanded: false,
        deletedIcon: '▸',
        draft: '',
        alert: undefined,
      })
    },
  )

  it('keeps the move menu open while moving a memo more than once', () => {
    const doc = new Y.Doc()
    addMemo(doc, { id: 'memo-a', text: '最初の案', order: 0 })
    addMemo(doc, { id: 'memo-b', text: '次の案', order: 1 })
    addMemo(doc, { id: 'memo-c', text: '最後の案', order: 2 })
    mountMemoPanel(doc)

    openMemoMenu('memo-b')
    clickButton('上へ')
    clickButton('下へ')
    clickButton('下へ')

    expect(readMoveMenuOutput(doc)).toEqual({
      menuOpen: true,
      panel: {
        memos: [
          {
            id: 'memo-a',
            text: '最初の案',
            order: 0,
            state: { kind: 'unorganized' },
          },
          {
            id: 'memo-c',
            text: '最後の案',
            order: 1,
            state: { kind: 'unorganized' },
          },
          {
            id: 'memo-b',
            text: '次の案',
            order: 2,
            state: { kind: 'unorganized' },
          },
        ],
        activeRows: ['最初の案', '最後の案', '次の案'],
        activeEmptyMessage: null,
        deletedRows: [],
        deletedToggleVisible: false,
        deletedExpanded: false,
        deletedIcon: null,
        draft: '',
        alert: undefined,
      },
    })
  })

  it('deletes and restores a memo without changing legacy adoption metadata', () => {
    const doc = new Y.Doc()
    setBody(doc, '# Section')
    addMemo(doc, { id: 'memo-a', text: '最初の案', order: 0 })
    const memo = doc.getMap<Y.Map<unknown>>('memos').get('memo-a')
    if (!memo) throw new Error('The memo was not added')
    const legacyAdoptedTo = { legacy: 'section heading position' }
    const legacyAdoptedAt = '2026-01-02T03:04:05.000Z'
    memo.set('adoptedTo', legacyAdoptedTo)
    memo.set('adoptedAt', legacyAdoptedAt)
    mountMemoPanel(doc)

    const readLegacyMetadata = () => ({
      adoptedTo: memo.get('adoptedTo'),
      adoptedAt: memo.get('adoptedAt'),
    })
    const snapshots = []
    openMemoMenu('memo-a')
    clickButton('削除')
    snapshots.push({
      action: 'deleted',
      panel: readPanelOutput(doc),
      legacyMetadata: readLegacyMetadata(),
    })
    openDeletedMemos()
    snapshots.push({
      action: 'expanded',
      panel: readPanelOutput(doc),
      legacyMetadata: readLegacyMetadata(),
    })
    clickButton('戻す')
    snapshots.push({
      action: 'restored',
      panel: readPanelOutput(doc),
      legacyMetadata: readLegacyMetadata(),
    })

    expect(snapshots).toEqual([
      {
        action: 'deleted',
        panel: {
          memos: [
            {
              id: 'memo-a',
              text: '最初の案',
              order: 0,
              state: { kind: 'dismissed' },
            },
          ],
          activeRows: [],
          activeEmptyMessage: 'メモはありません。',
          deletedRows: [],
          deletedToggleVisible: true,
          deletedExpanded: false,
          deletedIcon: '▸',
          draft: '',
          alert: undefined,
        },
        legacyMetadata: {
          adoptedTo: { legacy: 'section heading position' },
          adoptedAt: '2026-01-02T03:04:05.000Z',
        },
      },
      {
        action: 'expanded',
        panel: {
          memos: [
            {
              id: 'memo-a',
              text: '最初の案',
              order: 0,
              state: { kind: 'dismissed' },
            },
          ],
          activeRows: [],
          activeEmptyMessage: 'メモはありません。',
          deletedRows: ['最初の案'],
          deletedToggleVisible: true,
          deletedExpanded: true,
          deletedIcon: '▾',
          draft: '',
          alert: undefined,
        },
        legacyMetadata: {
          adoptedTo: { legacy: 'section heading position' },
          adoptedAt: '2026-01-02T03:04:05.000Z',
        },
      },
      {
        action: 'restored',
        panel: {
          memos: [
            {
              id: 'memo-a',
              text: '最初の案',
              order: 0,
              state: { kind: 'unorganized' },
            },
          ],
          activeRows: ['最初の案'],
          activeEmptyMessage: null,
          deletedRows: [],
          deletedToggleVisible: false,
          deletedExpanded: false,
          deletedIcon: null,
          draft: '',
          alert: undefined,
        },
        legacyMetadata: {
          adoptedTo: { legacy: 'section heading position' },
          adoptedAt: '2026-01-02T03:04:05.000Z',
        },
      },
    ])
  })

  it('shows an alert when a delete action fails', () => {
    const doc = new Y.Doc()
    addMemo(doc, { id: 'memo-a', text: '最初の案', order: 0 })
    mountMemoPanel(doc)
    memoMocks.failNextDismiss = true

    openMemoMenu('memo-a')
    clickButton('削除')

    expect(readPanelOutput(doc)).toEqual({
      memos: [
        {
          id: 'memo-a',
          text: '最初の案',
          order: 0,
          state: { kind: 'unorganized' },
        },
      ],
      activeRows: ['最初の案'],
      activeEmptyMessage: null,
      deletedRows: [],
      deletedToggleVisible: false,
      deletedExpanded: false,
      deletedIcon: null,
      draft: '',
      alert: 'メモを更新できませんでした。',
    })
  })
})
