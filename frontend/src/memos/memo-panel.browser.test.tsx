import '#index.css'

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import * as Y from 'yjs'

import { addMemo, dismissMemo, listMemos, setBody } from '#article/index'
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

const mountMemoPanel = (doc: Y.Doc) => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)

  act(() => {
    root?.render(<MemoPanel doc={doc} />)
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
    `[data-memo-id="${memoId}"] button`,
  )
  if (!trigger) throw new Error(`The memo menu of ${memoId} is missing`)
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
    memos: listMemos(doc).map(({ id, ...memo }) => ({
      ...memo,
      id: id === generatedId ? 'generated-id' : id,
    })),
    activeRows: [
      ...(host?.querySelectorAll(
        '[aria-label="メモ一覧"] [role="listitem"] p',
      ) ?? []),
    ].map((item) => item.textContent),
    activeEmptyMessage:
      host?.querySelector('[data-empty-memos]')?.textContent ?? null,
    deletedRows: [
      ...(host?.querySelectorAll(
        '[aria-label="削除したメモ一覧"] [role="listitem"] p',
      ) ?? []),
    ].map((item) => item.textContent),
    deletedToggleVisible: deletedToggle !== undefined,
    deletedExpanded: deletedToggle?.getAttribute('aria-expanded') === 'true',
    deletedIcon:
      deletedToggle?.querySelector('[aria-hidden="true"]')?.textContent ?? null,
    deletedEmptyMessage:
      host?.querySelector('[data-empty-deleted-memos]')?.textContent ?? null,
    draft: host?.querySelector<HTMLInputElement>('#new-memo')?.value,
    alert: host?.querySelector('[role="alert"]')?.textContent,
  }
}

beforeEach(() => {
  memoMocks.failNextDismiss = false
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

afterEach(async () => {
  act(() => {
    root?.unmount()
  })
  await page.viewport(1280, 800)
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
      deletedEmptyMessage: null,
      draft: '',
      alert: undefined,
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
      deletedEmptyMessage: null,
      draft: '   ',
      alert: undefined,
    })
  })

  it('uses phone-sized memo input, rows, and deleted memo controls', async () => {
    await page.viewport(375, 667)
    const doc = new Y.Doc()
    addMemo(doc, { id: 'memo-active', text: '短いメモ', order: 0 })
    addMemo(doc, { id: 'memo-deleted', text: '削除済みのメモ', order: 1 })
    dismissMemo(doc, 'memo-deleted')
    mountMemoPanel(doc)

    const input = host?.querySelector<HTMLInputElement>('#new-memo')
    const label = host?.querySelector<HTMLLabelElement>('label[for="new-memo"]')
    const activeRow = host?.querySelector<HTMLElement>(
      '[aria-label="メモ一覧"] [role="listitem"]',
    )
    const activeText = activeRow?.querySelector('p')
    const deletedToggle = [...(host?.querySelectorAll('button') ?? [])].find(
      (button) => button.textContent.includes('削除したメモ'),
    )
    if (!input || !label || !activeRow || !activeText || !deletedToggle)
      throw new Error('The phone memo panel is incomplete')

    openDeletedMemos()
    const deletedRow = host?.querySelector<HTMLElement>(
      '[aria-label="削除したメモ一覧"] [role="listitem"]',
    )
    const restoreButton = deletedRow?.querySelector('button')
    if (!deletedRow || !restoreButton)
      throw new Error('The deleted memo row is missing')

    const readPhoneStyles = () => ({
      input: {
        placeholder: input.getAttribute('placeholder'),
        ariaLabel: input.getAttribute('aria-label'),
        labelIsScreenReaderOnly: label.classList.contains('sr-only'),
        height: getComputedStyle(input).height,
      },
      activeRow: {
        minHeight: getComputedStyle(activeRow).minHeight,
        alignItems: getComputedStyle(activeRow).alignItems,
        borderBottomWidth: getComputedStyle(activeRow).borderBottomWidth,
        fontSize: getComputedStyle(activeText).fontSize,
      },
      deletedToggle: {
        height: getComputedStyle(deletedToggle).height,
        fontSize: getComputedStyle(deletedToggle).fontSize,
        icon: deletedToggle.querySelector('[aria-hidden="true"]')?.textContent,
      },
      deletedRow: {
        alignItems: getComputedStyle(deletedRow).alignItems,
        borderTopWidth: getComputedStyle(deletedRow).borderTopWidth,
        restoreLabel: restoreButton.textContent,
      },
    })
    expect(readPhoneStyles()).toEqual({
      input: {
        placeholder: 'メモを足す',
        ariaLabel: 'メモを足す',
        labelIsScreenReaderOnly: true,
        height: '44px',
      },
      activeRow: {
        minHeight: '52px',
        alignItems: 'center',
        borderBottomWidth: '1px',
        fontSize: '15px',
      },
      deletedToggle: {
        height: '48px',
        fontSize: '13px',
        icon: '▾',
      },
      deletedRow: {
        alignItems: 'center',
        borderTopWidth: '1px',
        restoreLabel: '戻す',
      },
    })
  })

  it('keeps a memo with multiple lines fully visible', () => {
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
      activeRows: ['最初の行です。\n次の行には補足を書きます。'],
      activeEmptyMessage: null,
      deletedRows: [],
      deletedToggleVisible: false,
      deletedExpanded: false,
      deletedIcon: null,
      deletedEmptyMessage: null,
      draft: '',
      alert: undefined,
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
        deletedEmptyMessage: null,
        draft: '',
        alert: undefined,
      })
    },
  )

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
          activeEmptyMessage: null,
          deletedRows: [],
          deletedToggleVisible: true,
          deletedExpanded: false,
          deletedIcon: '▸',
          deletedEmptyMessage: null,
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
          activeEmptyMessage: null,
          deletedRows: ['最初の案'],
          deletedToggleVisible: true,
          deletedExpanded: true,
          deletedIcon: '▾',
          deletedEmptyMessage: null,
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
          deletedEmptyMessage: null,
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
      deletedEmptyMessage: null,
      draft: '',
      alert: 'メモを更新できませんでした。',
    })
  })
})
