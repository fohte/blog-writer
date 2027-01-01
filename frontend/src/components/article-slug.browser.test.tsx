import '#index.css'

import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'

import { ArticleSlug } from '#components/article-slug'

let host: HTMLDivElement
let root: Root
let setExternalSlug: (slug: string | undefined) => void
let setExternalPublished: (published: boolean) => void
let changes: Array<string | undefined>
let saveSucceeds: boolean

function renderSlug(
  initialSlug: string | undefined,
  mobile = false,
  published = false,
  publicationStatus?: 'running',
) {
  function Harness() {
    const [slug, setSlug] = useState(initialSlug)
    const [isPublished, setIsPublished] = useState(published)
    setExternalSlug = setSlug
    setExternalPublished = setIsPublished
    return (
      <ArticleSlug
        mobile={mobile}
        published={isPublished}
        publicationStatus={publicationStatus}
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

function readClosedRowText() {
  return host.querySelector('.editor-slug-text')?.textContent
}

function readRunningSlugState() {
  return {
    row: readClosedRowText(),
    editButton: host.querySelector('button[aria-label="slug を変更"]') !== null,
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

function readKeyboardOutput(bubbledKeys: string[]) {
  return { bubbledKeys, state: readState() }
}

function readMobileInputOptions() {
  const input = host.querySelector<HTMLInputElement>('input[aria-label="slug"]')
  return {
    autoCapitalize: input?.getAttribute('autocapitalize'),
    autoCorrect: input?.getAttribute('autocorrect'),
    spellCheck: input?.spellcheck,
  }
}

function readInputAppearance() {
  const input = host.querySelector<HTMLInputElement>('input[aria-label="slug"]')
  if (input === null) return undefined
  const style = getComputedStyle(input)
  return {
    ariaInvalid: input.getAttribute('aria-invalid'),
    fontSize: style.fontSize,
    borderColor: style.borderColor,
    boxShadow: style.boxShadow,
  }
}

async function waitForInputBorderColor(color: string) {
  await vi.waitFor(() => {
    const input = host.querySelector<HTMLInputElement>(
      'input[aria-label="slug"]',
    )
    if (input === null || getComputedStyle(input).borderColor !== color)
      throw new Error(`Waiting for border color ${color}`)
  })
}

function readInputAppearanceStates(
  valid: ReturnType<typeof readInputAppearance>,
  invalid: ReturnType<typeof readInputAppearance>,
) {
  return { valid, invalid }
}

function readInvalidInputFeedback() {
  const input = host.querySelector<HTMLInputElement>('input[aria-label="slug"]')
  const reason = host.querySelector<HTMLElement>('[role="alert"]')
  return {
    keyboardHint: host.querySelector('.editor-slug-hint-text')?.textContent,
    reasonStartsAtInput:
      input !== null &&
      reason !== null &&
      reason.getBoundingClientRect().left ===
        input.getBoundingClientRect().left,
  }
}

function readSlugLabelCenter() {
  const label = host.querySelector<HTMLElement>(
    '.editor-slug-text > :first-child',
  )
  if (label === null) return undefined
  const { top, height } = label.getBoundingClientRect()
  return top + height / 2
}

function readInputCenter() {
  const input = host.querySelector<HTMLInputElement>('input[aria-label="slug"]')
  if (input === null) return undefined
  const { top, height } = input.getBoundingClientRect()
  return top + height / 2
}

function readLabelAlignment(displayLabelCenter: number | undefined) {
  const editingLabelCenter = readSlugLabelCenter()
  const inputCenter = readInputCenter()
  if (
    displayLabelCenter === undefined ||
    editingLabelCenter === undefined ||
    inputCenter === undefined
  )
    return undefined
  return {
    labelStayedCentered: Math.abs(editingLabelCenter - displayLabelCenter) < 1,
    labelCenteredOnInput: Math.abs(editingLabelCenter - inputCenter) < 1,
  }
}

function readPhoneValidationGap() {
  const input = host.querySelector<HTMLInputElement>('input[aria-label="slug"]')
  const reason = host.querySelector<HTMLElement>('[role="alert"]')
  return input === null || reason === null
    ? undefined
    : reason.getBoundingClientRect().top - input.getBoundingClientRect().bottom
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
  it.each([
    ['desktop', false],
    ['phone', true],
  ])('locks the %s slug with the running label', (_name, mobile) => {
    renderSlug('sample-entry', mobile, true, 'running')

    expect(readRunningSlugState()).toEqual({
      row: 'slugsample-entry公開中',
      editButton: false,
    })
  })

  it.each([
    ['desktop', false],
    ['phone', true],
  ])('keeps the %s published slug out of edit mode', (_name, mobile) => {
    renderSlug('sample-entry', mobile, true)

    const readPublishedSlugState = () => ({
      row: readClosedRowText(),
      editButton: host.querySelector('button[aria-label="slug を変更"]')
        ?.textContent,
      input: host.querySelector<HTMLInputElement>('input[aria-label="slug"]')
        ?.value,
    })
    expect(readPublishedSlugState()).toEqual({
      row: 'slugsample-entry公開済み',
      editButton: undefined,
      input: undefined,
    })
  })

  it.each([
    ['desktop', false],
    ['phone', true],
  ])('uses the editor slug size for the published %s row', (_name, mobile) => {
    renderSlug('sample-entry', mobile, true)

    const row = host.querySelector<HTMLElement>('.editor-slug-text')
    expect(row === null ? undefined : getComputedStyle(row).fontSize).toBe(
      '13px',
    )
  })

  it('switches to the published slug after publication loads', () => {
    renderSlug('sample-entry')

    act(() => {
      setExternalPublished(true)
    })

    const readPublishedSlugState = () => ({
      row: readClosedRowText(),
      editButton: host.querySelector('button[aria-label="slug を変更"]')
        ?.textContent,
    })
    expect(readPublishedSlugState()).toEqual({
      row: 'slugsample-entry公開済み',
      editButton: undefined,
    })
  })

  it.each([
    {
      name: 'configured desktop slug',
      slug: 'field-notes',
      mobile: false,
      rowText: 'slugfield-notes',
    },
    {
      name: 'unset desktop slug',
      slug: undefined,
      mobile: false,
      rowText: 'slug未設定',
    },
    {
      name: 'configured phone slug',
      slug: 'field-notes',
      mobile: true,
      rowText: 'slugfield-notes',
    },
    {
      name: 'unset phone slug',
      slug: undefined,
      mobile: true,
      rowText: 'slug未設定',
    },
  ])('labels the $name in its closed row', ({ slug, mobile, rowText }) => {
    renderSlug(slug, mobile)

    const readOutput = () => ({ rowText: readClosedRowText() })
    expect(readOutput()).toEqual({ rowText })
  })

  it('shows an empty saved slug as unset', () => {
    renderSlug('')

    expect(readState()).toEqual({
      button: '未設定',
      input: undefined,
      error: undefined,
      changes: [],
    })
  })

  it('prevents phone keyboards from rewriting the slug', async () => {
    renderSlug('field-notes', true)
    await openEditor()

    expect(readMobileInputOptions()).toEqual({
      autoCapitalize: 'none',
      autoCorrect: 'off',
      spellCheck: false,
    })
  })

  it('matches the desktop input size and border colors', async () => {
    host.classList.add('dark')
    renderSlug('field-notes')
    await openEditor()
    await waitForInputBorderColor('rgb(250, 250, 250)')
    const valid = readInputAppearance()
    await fillSlug('field notes')
    await waitForInputBorderColor('rgb(239, 68, 68)')
    const invalid = readInputAppearance()

    expect(readInputAppearanceStates(valid, invalid)).toEqual({
      valid: {
        ariaInvalid: 'false',
        fontSize: '13px',
        borderColor: 'rgb(250, 250, 250)',
        boxShadow: 'none',
      },
      invalid: {
        ariaInvalid: 'true',
        fontSize: '13px',
        borderColor: 'rgb(239, 68, 68)',
        boxShadow: 'none',
      },
    })
  })

  it('aligns desktop validation feedback with the input and hides keyboard hints', async () => {
    renderSlug('field-notes')
    await openEditor()
    await fillSlug('field notes')

    expect(readInvalidInputFeedback()).toEqual({
      keyboardHint: undefined,
      reasonStartsAtInput: true,
    })
  })

  it('keeps the desktop slug label centered when editing starts', async () => {
    renderSlug('field-notes')
    const displayLabelCenter = readSlugLabelCenter()
    await openEditor()

    expect(readLabelAlignment(displayLabelCenter)).toEqual({
      labelStayedCentered: true,
      labelCenteredOnInput: true,
    })
  })

  it('keeps six pixels between the phone input and validation reason', async () => {
    renderSlug('field notes', true)
    await openEditor()

    expect(readPhoneValidationGap()).toBe(6)
  })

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

  it('only stops Escape from reaching the surrounding editor', async () => {
    renderSlug('field-notes')
    await openEditor()
    const bubbledKeys: string[] = []
    const onKeyDown = (event: KeyboardEvent) => {
      bubbledKeys.push(event.key)
    }
    window.addEventListener('keydown', onKeyDown)
    const input = host.querySelector<HTMLInputElement>(
      'input[aria-label="slug"]',
    )
    const safariEscape = new KeyboardEvent('keydown', {
      bubbles: true,
      key: 'Escape',
    })
    Object.defineProperty(safariEscape, 'keyCode', { value: 229 })
    act(() => {
      input?.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, key: 'm' }),
      )
      input?.dispatchEvent(
        new KeyboardEvent('keydown', {
          bubbles: true,
          isComposing: true,
          key: 'Escape',
        }),
      )
      input?.dispatchEvent(safariEscape)
    })
    window.removeEventListener('keydown', onKeyDown)

    expect(readKeyboardOutput(bubbledKeys)).toEqual({
      bubbledKeys: ['m'],
      state: {
        button: undefined,
        input: 'field-notes',
        error: undefined,
        changes: [],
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

  it('keeps a remote value when the draft returns to its starting value', async () => {
    renderSlug('starting-notes')
    await openEditor()
    await fillSlug('temporary-notes')
    await fillSlug('starting-notes')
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
