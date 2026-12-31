import '#index.css'

import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { ArticlePublishSlug } from '#components/article-publish-slug'

let host: HTMLDivElement
let root: Root
let updateRemoteSlug: (slug: string) => void
let slugChanges: Array<string | undefined>

function renderSlug(initialSlug: string) {
  function Harness() {
    const [slug, setSlug] = useState(initialSlug)
    const [editing, setEditing] = useState(initialSlug === '')
    updateRemoteSlug = setSlug

    return (
      <ArticlePublishSlug
        editing={editing}
        frontmatter="title: Entry"
        onEditingChange={setEditing}
        onSlugChange={(nextSlug) => {
          slugChanges.push(nextSlug)
          setSlug(nextSlug ?? '')
          return true
        }}
        pathTemplate="posts/{slug}.md"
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
  const display = host.querySelector('button[aria-label="slug を変更"]')

  return {
    displayedSlug: display?.parentElement?.querySelector('span')?.textContent,
    inputValue: input?.value,
    error: host.querySelector('[role="alert"]')?.textContent,
    changes: [...slugChanges],
  }
}

function readImeOutput(composingState: ReturnType<typeof readState>) {
  return { composingState, afterEnter: readState() }
}

function readInvalidInputOutput(invalidState: ReturnType<typeof readState>) {
  return { invalidState, afterCorrection: readState() }
}

function readRemoteUpdateOutput(
  closedState: ReturnType<typeof readState>,
  editingState: ReturnType<typeof readState>,
) {
  return { closedState, editingState, afterCancel: readState() }
}

function readUntouchedRemoteEditOutput(
  editingState: ReturnType<typeof readState>,
) {
  return { editingState, afterBlur: readState() }
}

function readRemoteUpdateSequenceOutput(
  afterSave: ReturnType<typeof readState>,
  afterRemoteUnset: ReturnType<typeof readState>,
) {
  return { afterSave, afterRemoteUnset, afterRemoteValue: readState() }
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

function blurInput() {
  act(() => {
    host.querySelector<HTMLInputElement>('input[aria-label="slug"]')?.blur()
  })
}

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  await page.viewport(1280, 800)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  slugChanges = []
})

afterEach(() => {
  act(() => {
    root.unmount()
  })
  host.remove()
  vi.unstubAllGlobals()
})

describe('ArticlePublishSlug', () => {
  it('saves a confirmed slug', async () => {
    renderSlug('sample-post')
    await openEditor()
    await fillSlug('changed-post')
    await press('{Enter}')

    expect(readState()).toEqual({
      displayedSlug: 'changed-post',
      inputValue: undefined,
      error: undefined,
      changes: ['changed-post'],
    })
  })

  it('saves a slug when the input loses focus', async () => {
    renderSlug('sample-post')
    await openEditor()
    await fillSlug('blurred-post')
    blurInput()

    expect(readState()).toEqual({
      displayedSlug: 'blurred-post',
      inputValue: undefined,
      error: undefined,
      changes: ['blurred-post'],
    })
  })

  it('saves the original slug again after clearing it', async () => {
    renderSlug('sample-post')
    await openEditor()
    await fillSlug('')
    await press('{Enter}')
    await fillSlug('sample-post')
    await press('{Enter}')

    expect(readState()).toEqual({
      displayedSlug: 'sample-post',
      inputValue: undefined,
      error: undefined,
      changes: [undefined, 'sample-post'],
    })
  })

  it('cancels an edit without changing the saved slug', async () => {
    renderSlug('sample-post')
    await openEditor()
    await fillSlug('discarded-post')
    await press('{Escape}')

    expect(readState()).toEqual({
      displayedSlug: 'sample-post',
      inputValue: undefined,
      error: undefined,
      changes: [],
    })
  })

  it('keeps an unset slug empty when Escape is pressed', async () => {
    renderSlug('')
    await fillSlug('temporary-post')
    await press('{Escape}')

    expect(readState()).toEqual({
      displayedSlug: undefined,
      inputValue: '',
      error: '! slug が未設定です。決めると PR を作れます。',
      changes: [],
    })
  })

  it('keeps the slug editor open when an empty value is confirmed', async () => {
    renderSlug('sample-post')
    await openEditor()
    await fillSlug('')
    await press('{Enter}')

    expect(readState()).toEqual({
      displayedSlug: undefined,
      inputValue: '',
      error: '! slug が未設定です。決めると PR を作れます。',
      changes: [undefined],
    })
  })

  it('does not confirm the Enter key that ends an IME composition', async () => {
    renderSlug('sample-post')
    await openEditor()
    await fillSlug('sample-post-ja')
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
        displayedSlug: undefined,
        inputValue: 'sample-post-ja',
        error: undefined,
        changes: [],
      },
      afterEnter: {
        displayedSlug: 'sample-post-ja',
        inputValue: undefined,
        error: undefined,
        changes: ['sample-post-ja'],
      },
    })
  })

  it('keeps invalid input open until it is corrected', async () => {
    renderSlug('sample-post')
    await openEditor()
    await fillSlug('sample post')
    await press('{Enter}')
    const invalidState = readState()
    await fillSlug('corrected-post')
    await press('{Enter}')

    expect(readInvalidInputOutput(invalidState)).toEqual({
      invalidState: {
        displayedSlug: undefined,
        inputValue: 'sample post',
        error: '! 英数字と . _ - だけを使えます。先頭は英数字にしてください。',
        changes: [],
      },
      afterCorrection: {
        displayedSlug: 'corrected-post',
        inputValue: undefined,
        error: undefined,
        changes: ['corrected-post'],
      },
    })
  })

  it('shows remote updates when closed and keeps the draft while editing', async () => {
    renderSlug('sample-post')
    act(() => {
      updateRemoteSlug('remote-post')
    })
    const closedState = readState()
    await openEditor()
    await fillSlug('local-draft')
    act(() => {
      updateRemoteSlug('new-remote-post')
    })
    const editingState = readState()
    await press('{Escape}')

    expect(readRemoteUpdateOutput(closedState, editingState)).toEqual({
      closedState: {
        displayedSlug: 'remote-post',
        inputValue: undefined,
        error: undefined,
        changes: [],
      },
      editingState: {
        displayedSlug: undefined,
        inputValue: 'local-draft',
        error: undefined,
        changes: [],
      },
      afterCancel: {
        displayedSlug: 'new-remote-post',
        inputValue: undefined,
        error: undefined,
        changes: [],
      },
    })
  })

  it('closes an untouched editor after applying a remote slug without saving', async () => {
    renderSlug('sample-post')
    await openEditor()
    act(() => {
      updateRemoteSlug('remote-post')
    })
    const editingState = readState()
    blurInput()

    expect(readUntouchedRemoteEditOutput(editingState)).toEqual({
      editingState: {
        displayedSlug: undefined,
        inputValue: 'remote-post',
        error: undefined,
        changes: [],
      },
      afterBlur: {
        displayedSlug: 'remote-post',
        inputValue: undefined,
        error: undefined,
        changes: [],
      },
    })
  })

  it('shows a remote slug in display mode when the unset editor was untouched', () => {
    renderSlug('')
    act(() => {
      updateRemoteSlug('remote-post')
    })

    expect(readState()).toEqual({
      displayedSlug: 'remote-post',
      inputValue: undefined,
      error: undefined,
      changes: [],
    })
  })

  it('opens the editor when a remote update unsets the slug', () => {
    renderSlug('sample-post')
    act(() => {
      updateRemoteSlug('')
    })

    expect(readState()).toEqual({
      displayedSlug: undefined,
      inputValue: '',
      error: '! slug が未設定です。決めると PR を作れます。',
      changes: [],
    })
  })

  it.each([
    {
      name: 'a saved slug',
      initialSlug: 'sample-post',
      editedSlug: 'edited-post',
      restoredSlug: 'sample-post',
    },
    {
      name: 'an unset slug',
      initialSlug: '',
      editedSlug: 'temporary-post',
      restoredSlug: '',
    },
  ])(
    'keeps the remote value when editing $name back to its starting value',
    async ({ initialSlug, editedSlug, restoredSlug }) => {
      renderSlug(initialSlug)
      if (initialSlug !== '') await openEditor()
      await fillSlug(editedSlug)
      act(() => {
        updateRemoteSlug('remote-post')
      })
      await fillSlug(restoredSlug)
      await press('{Enter}')

      expect(readState()).toEqual({
        displayedSlug: 'remote-post',
        inputValue: undefined,
        error: undefined,
        changes: [],
      })
    },
  )

  it('saves the original slug after a remote update unsets it', async () => {
    renderSlug('sample-post')
    await openEditor()
    await fillSlug('edited-post')
    act(() => {
      updateRemoteSlug('')
    })
    await fillSlug('sample-post')
    await press('{Enter}')
    await fillSlug('sample-post')
    await press('{Enter}')

    expect(readState()).toEqual({
      displayedSlug: 'sample-post',
      inputValue: undefined,
      error: undefined,
      changes: ['sample-post'],
    })
  })

  it('saves the original slug after an untouched slug is remotely unset', async () => {
    renderSlug('sample-post')
    act(() => {
      updateRemoteSlug('')
    })
    await fillSlug('sample-post')
    await press('{Enter}')

    expect(readState()).toEqual({
      displayedSlug: 'sample-post',
      inputValue: undefined,
      error: undefined,
      changes: ['sample-post'],
    })
  })

  it('clears a cancelled draft when a remote update unsets the slug', async () => {
    renderSlug('sample-post')
    await openEditor()
    await fillSlug('discarded-post')
    await press('{Escape}')
    act(() => {
      updateRemoteSlug('')
    })

    expect(readState()).toEqual({
      displayedSlug: undefined,
      inputValue: '',
      error: '! slug が未設定です。決めると PR を作れます。',
      changes: [],
    })
  })

  it('saves the previous slug after a remote update reaches an untouched editor', async () => {
    renderSlug('sample-post')
    await openEditor()
    act(() => {
      updateRemoteSlug('remote-post')
    })
    await fillSlug('sample-post')
    await press('{Enter}')

    expect(readState()).toEqual({
      displayedSlug: 'sample-post',
      inputValue: undefined,
      error: undefined,
      changes: ['sample-post'],
    })
  })

  it('applies rapid remote slug changes after saving', async () => {
    renderSlug('')
    await fillSlug('sample-post')
    await press('{Enter}')
    const afterSave = readState()
    act(() => {
      updateRemoteSlug('')
    })
    const afterRemoteUnset = readState()
    act(() => {
      updateRemoteSlug('remote-post')
    })

    expect(readRemoteUpdateSequenceOutput(afterSave, afterRemoteUnset)).toEqual(
      {
        afterSave: {
          displayedSlug: 'sample-post',
          inputValue: undefined,
          error: undefined,
          changes: ['sample-post'],
        },
        afterRemoteUnset: {
          displayedSlug: undefined,
          inputValue: '',
          error: '! slug が未設定です。決めると PR を作れます。',
          changes: ['sample-post'],
        },
        afterRemoteValue: {
          displayedSlug: 'remote-post',
          inputValue: undefined,
          error: undefined,
          changes: ['sample-post'],
        },
      },
    )
  })
})
