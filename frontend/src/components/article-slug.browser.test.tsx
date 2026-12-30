import '#index.css'

import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { ArticleSlug } from '#components/article-slug'

let host: HTMLDivElement
let root: Root
let setExternalSlug: (slug: string | undefined) => void
let changes: Array<string | undefined>
let saveSucceeds: boolean

function renderSlug(initialSlug: string | undefined) {
  function Harness() {
    const [slug, setSlug] = useState(initialSlug)
    setExternalSlug = setSlug
    return (
      <ArticleSlug
        onSlugChange={(nextSlug) => {
          changes.push(nextSlug)
          if (saveSucceeds) setSlug(nextSlug)
          return saveSucceeds
        }}
        slug={slug}
      />
    )
  }

  act(() => {
    root.render(<Harness />)
  })
}

function readState() {
  const input = host.querySelector<HTMLInputElement>('input[aria-label="slug"]')
  return {
    button: host.querySelector('button[aria-label="slug を変更"]')?.textContent,
    input: input?.value,
    error: host.querySelector('[role="alert"]')?.textContent,
    changes: [...changes],
  }
}

function readInvalidSlugOutput(
  initialState: ReturnType<typeof readState>,
  afterBlur: ReturnType<typeof readState>,
  afterCorrection: ReturnType<typeof readState>,
) {
  return { initialState, afterBlur, afterCorrection, afterSave: readState() }
}

function readImeOutput(composingState: ReturnType<typeof readState>) {
  return { composingState, afterEnter: readState() }
}

function readRemoteSlugOutput(
  closedState: ReturnType<typeof readState>,
  editingState: ReturnType<typeof readState>,
) {
  return { closedState, editingState, afterCancel: readState() }
}

function readFailedSaveOutput(failedState: ReturnType<typeof readState>) {
  return { failedState, afterRetry: readState() }
}

async function openEditor() {
  await act(async () => {
    await userEvent.click(page.getByRole('button', { name: 'slug を変更' }))
  })
}

async function fillSlug(value: string) {
  await act(async () => {
    await userEvent.fill(page.getByRole('textbox', { name: 'slug' }), value)
  })
}

async function press(key: string) {
  await act(async () => {
    await userEvent.keyboard(key)
  })
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  await page.viewport(1280, 800)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  changes = []
  saveSucceeds = true
})

afterEach(() => {
  act(() => {
    root.unmount()
  })
  host.remove()
  vi.unstubAllGlobals()
})

describe('article slug field', () => {
  it('saves a valid slug when the field loses focus', async () => {
    renderSlug(undefined)
    await openEditor()
    await fillSlug('field-notes')
    act(() => {
      host.querySelector<HTMLInputElement>('input[aria-label="slug"]')?.blur()
    })

    expect(readState()).toEqual({
      button: 'field-notes',
      input: undefined,
      error: undefined,
      changes: ['field-notes'],
    })
  })

  it('clears a slug when an empty value is confirmed', async () => {
    renderSlug('field-notes')
    await openEditor()
    await fillSlug('')
    await press('{Enter}')

    expect(readState()).toEqual({
      button: '未設定',
      input: undefined,
      error: undefined,
      changes: [undefined],
    })
  })

  it('restores the saved value when editing is canceled', async () => {
    renderSlug('field-notes')
    await openEditor()
    await fillSlug('local-draft')
    await press('{Escape}')

    expect(readState()).toEqual({
      button: 'field-notes',
      input: undefined,
      error: undefined,
      changes: [],
    })
  })

  it('keeps the draft after a failed save and saves it on retry', async () => {
    renderSlug('field-notes')
    saveSucceeds = false
    await openEditor()
    await fillSlug('retry-notes')
    await press('{Enter}')
    const failedState = readState()

    saveSucceeds = true
    await press('{Enter}')

    expect(readFailedSaveOutput(failedState)).toEqual({
      failedState: {
        button: undefined,
        input: 'retry-notes',
        error: undefined,
        changes: ['retry-notes'],
      },
      afterRetry: {
        button: 'retry-notes',
        input: undefined,
        error: undefined,
        changes: ['retry-notes', 'retry-notes'],
      },
    })
  })

  it('saves a new value after reopening the field', async () => {
    renderSlug('field-notes')
    await openEditor()
    await fillSlug('first-notes')
    await press('{Enter}')
    await openEditor()
    await fillSlug('second-notes')
    await press('{Enter}')

    expect(readState()).toEqual({
      button: 'second-notes',
      input: undefined,
      error: undefined,
      changes: ['first-notes', 'second-notes'],
    })
  })

  it('keeps an invalid saved slug open with its reason until corrected', async () => {
    renderSlug('field notes')
    await openEditor()
    const initialState = readState()
    act(() => {
      host.querySelector<HTMLInputElement>('input[aria-label="slug"]')?.blur()
    })
    const afterBlur = readState()
    await fillSlug('corrected-notes')
    const afterCorrection = readState()
    await press('{Enter}')

    expect(
      readInvalidSlugOutput(initialState, afterBlur, afterCorrection),
    ).toEqual({
      initialState: {
        button: undefined,
        input: 'field notes',
        error: '! 英数字と . _ - だけを使えます。先頭は英数字にしてください。',
        changes: [],
      },
      afterBlur: {
        button: undefined,
        input: 'field notes',
        error: '! 英数字と . _ - だけを使えます。先頭は英数字にしてください。',
        changes: [],
      },
      afterCorrection: {
        button: undefined,
        input: 'corrected-notes',
        error: undefined,
        changes: [],
      },
      afterSave: {
        button: 'corrected-notes',
        input: undefined,
        error: undefined,
        changes: ['corrected-notes'],
      },
    })
  })

  it('ignores the Enter that confirms an IME composition', async () => {
    renderSlug('field-notes')
    await openEditor()
    await fillSlug('field-notes-ja')
    act(() => {
      host
        .querySelector<HTMLInputElement>('input[aria-label="slug"]')
        ?.dispatchEvent(
          new KeyboardEvent('keydown', {
            bubbles: true,
            isComposing: true,
            key: 'Enter',
          }),
        )
    })
    const composingState = readState()
    await press('{Enter}')

    expect(readImeOutput(composingState)).toEqual({
      composingState: {
        button: undefined,
        input: 'field-notes-ja',
        error: undefined,
        changes: [],
      },
      afterEnter: {
        button: 'field-notes-ja',
        input: undefined,
        error: undefined,
        changes: ['field-notes-ja'],
      },
    })
  })

  it('shows remote changes when closed and preserves the draft while editing', async () => {
    renderSlug('field-notes')
    act(() => {
      setExternalSlug('remote-notes')
    })
    const closedState = readState()
    await openEditor()
    await fillSlug('local-draft')
    act(() => {
      setExternalSlug('new-remote-notes')
    })
    const editingState = readState()
    await press('{Escape}')

    expect(readRemoteSlugOutput(closedState, editingState)).toEqual({
      closedState: {
        button: 'remote-notes',
        input: undefined,
        error: undefined,
        changes: [],
      },
      editingState: {
        button: undefined,
        input: 'local-draft',
        error: undefined,
        changes: [],
      },
      afterCancel: {
        button: 'new-remote-notes',
        input: undefined,
        error: undefined,
        changes: [],
      },
    })
  })

  it('keeps a remote value when the unchanged draft loses focus', async () => {
    renderSlug(undefined)
    await openEditor()
    act(() => {
      setExternalSlug('remote-notes')
    })
    act(() => {
      host.querySelector<HTMLInputElement>('input[aria-label="slug"]')?.blur()
    })

    expect(readState()).toEqual({
      button: 'remote-notes',
      input: undefined,
      error: undefined,
      changes: [],
    })
  })
})
